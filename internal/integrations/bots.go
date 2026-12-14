package integrations

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"connectrpc.com/connect"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/rowid"
)

// The bot RPCs: the admin surface over auth's bot accounts and their
// bearer tokens.

func (s *Service) ListBots(ctx context.Context, _ *connect.Request[integrationsv1.ListBotsRequest]) (*connect.Response[integrationsv1.ListBotsResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	bots, err := s.bots.ListBots(ctx)
	if err != nil {
		return nil, err
	}
	creds, err := s.bots.Credentials(ctx, nil, nil)
	if err != nil {
		return nil, err
	}
	people, err := s.creatorsOf(ctx, botCreatorIDs(bots, creds)...)
	if err != nil {
		return nil, err
	}
	res := &integrationsv1.ListBotsResponse{}
	for _, b := range bots {
		out, err := s.protoBot(ctx, b, creds, people)
		if err != nil {
			return nil, err
		}
		res.Bots = append(res.Bots, out)
	}
	return connect.NewResponse(res), nil
}

func (s *Service) CreateBot(ctx context.Context, req *connect.Request[integrationsv1.CreateBotRequest]) (*connect.Response[integrationsv1.CreateBotResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	bot, err := s.bots.CreateBot(ctx, req.Msg.Username, req.Msg.DisplayName, authctx.UserID(ctx))
	if err != nil {
		return nil, err
	}
	if bio := strings.TrimSpace(req.Msg.Bio); bio != "" {
		if bot, err = s.bots.UpdateBot(ctx, bot.ID, nil, nil, &bio); err != nil {
			return nil, err
		}
	}
	// The bot exists: a failed read of its creator's name leaves it out.
	people, err := s.creatorsOf(ctx, bot.CreatedBy)
	if err != nil {
		s.log.Error("bot create: read its creator", "bot", bot.ID, "err", err)
	}
	return connect.NewResponse(&integrationsv1.CreateBotResponse{Bot: toProtoBot(bot, nil, nil, people)}), nil
}

func (s *Service) UpdateBot(ctx context.Context, req *connect.Request[integrationsv1.UpdateBotRequest]) (*connect.Response[integrationsv1.UpdateBotResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	bot, err := s.bots.UpdateBot(ctx, req.Msg.Id, req.Msg.Username, req.Msg.DisplayName, req.Msg.Bio)
	if err != nil {
		return nil, err
	}
	out, err := s.botWithTokens(ctx, bot)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.UpdateBotResponse{Bot: out}), nil
}

// botWithTokens is one bot as ListBots would show it.
func (s *Service) botWithTokens(ctx context.Context, bot Bot) (*integrationsv1.Bot, error) {
	creds, err := s.bots.Credentials(ctx, []string{bot.ID}, nil)
	if err != nil {
		return nil, err
	}
	people, err := s.creatorsOf(ctx, botCreatorIDs([]Bot{bot}, creds)...)
	if err != nil {
		return nil, err
	}
	return s.protoBot(ctx, bot, creds, people)
}

// AddBotToSpace makes the bot a member of a space; bans hold. A bot
// enters a space with no live token for it by construction: each token
// is bound to the membership it was minted under and ended with it. The
// dead ones left by an earlier membership are deleted first as clean-up;
// that never touches a token of a membership the bot holds.
func (s *Service) AddBotToSpace(ctx context.Context, req *connect.Request[integrationsv1.AddBotToSpaceRequest]) (*connect.Response[integrationsv1.AddBotToSpaceResponse], error) {
	bot, err := s.liveBot(ctx, req.Msg.BotUserId)
	if err != nil {
		return nil, err
	}
	if err := rowid.Require(req.Msg.SpaceId, "space"); err != nil {
		return nil, err
	}
	if err := s.bots.DeleteDeadTokens(ctx, bot.ID); err != nil {
		return nil, err
	}
	if err := s.spaces.AddBotMember(ctx, req.Msg.SpaceId, bot.ID); err != nil {
		return nil, err
	}
	out, err := s.botWithTokens(ctx, bot)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.AddBotToSpaceResponse{Bot: out}), nil
}

// RemoveBotFromSpace takes the bot out of a space as a kick would. Its
// tokens for the space are bound to the membership and stop with it, in
// the same transaction; chat then deletes them, best-effort (adding the
// bot back and the sweep delete any left). Its hooks there keep their
// configuration and stop posting.
func (s *Service) RemoveBotFromSpace(ctx context.Context, req *connect.Request[integrationsv1.RemoveBotFromSpaceRequest]) (*connect.Response[integrationsv1.RemoveBotFromSpaceResponse], error) {
	bot, err := s.liveBot(ctx, req.Msg.BotUserId)
	if err != nil {
		return nil, err
	}
	if err := s.spaces.RemoveBotMember(ctx, req.Msg.SpaceId, bot.ID); err != nil {
		return nil, err
	}
	if err := s.disableHooksOfBotInSpace(ctx, req.Msg.SpaceId, bot.ID); err != nil {
		return nil, err
	}
	out, err := s.botWithTokens(ctx, bot)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.RemoveBotFromSpaceResponse{Bot: out}), nil
}

// liveBot is the gate and lookup the calls on one bot share.
func (s *Service) liveBot(ctx context.Context, id string) (Bot, error) {
	if err := s.requireManageWired(ctx); err != nil {
		return Bot{}, err
	}
	return s.activeBot(ctx, id, connect.NewError(connect.CodeFailedPrecondition, errors.New("that bot is deactivated")))
}

// activeBot is the bot, or refusal when it is deactivated. Each caller
// words the refusal for its own form.
func (s *Service) activeBot(ctx context.Context, id string, refusal error) (Bot, error) {
	bot, err := s.bots.GetBot(ctx, id)
	if err != nil {
		return Bot{}, err
	}
	if bot.DeactivatedAt != nil {
		return Bot{}, refusal
	}
	return bot, nil
}

// requireBotMember is refusal when the bot is not a member of the space.
func (s *Service) requireBotMember(ctx context.Context, botID, spaceID string, refusal error) error {
	member, err := s.spaces.IsSpaceMember(ctx, botID, spaceID)
	if err != nil {
		return err
	}
	if !member {
		return refusal
	}
	return nil
}

// DeactivateBot revokes the bot's credentials and disables its hooks.
func (s *Service) DeactivateBot(ctx context.Context, req *connect.Request[integrationsv1.DeactivateBotRequest]) (*connect.Response[integrationsv1.DeactivateBotResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	if err := s.bots.DeactivateBot(ctx, req.Msg.Id); err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.DeactivateBotResponse{}), nil
}

// CreateBotToken mints a bearer token for an existing bot, bound to one
// space it is in. The secret is in the response and nowhere else.
func (s *Service) CreateBotToken(ctx context.Context, req *connect.Request[integrationsv1.CreateBotTokenRequest]) (*connect.Response[integrationsv1.CreateBotTokenResponse], error) {
	bot, err := s.liveBot(ctx, req.Msg.BotUserId)
	if err != nil {
		return nil, err
	}
	spaceID := req.Msg.SpaceId
	if spaceID == "" {
		return nil, apierr.Field(connect.CodeInvalidArgument, "space_id", errors.New("choose a space"))
	}
	if err := rowid.Require(spaceID, "space"); err != nil {
		return nil, err
	}
	// The membership the token is minted under: auth binds the token to
	// it, so a removal (even one followed by the bot being added back)
	// between here and the insert fails the mint instead of leaving a
	// token behind.
	joined, member, err := s.spaces.MemberSince(ctx, bot.ID, spaceID)
	if err != nil {
		return nil, err
	}
	if !member {
		return nil, connect.NewError(connect.CodeFailedPrecondition,
			errors.New("the bot isn't a member of that space; add it to the space first"))
	}
	grants, ok := accesswire.FromProto(req.Msg.Permissions)
	if !ok {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unknown permission"))
	}
	if err := s.requireTokenGrants(ctx, spaceID, grants); err != nil {
		return nil, err
	}
	cred, secret, err := s.bots.MintCredential(ctx, MintRequest{
		HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: req.Msg.Name, Grants: grants,
		SpaceID: spaceID, MemberSince: joined, CreatedBy: authctx.UserID(ctx),
	})
	if err != nil {
		return nil, err
	}
	// The token exists and its secret is shown only here: a failed read
	// of its creator's name leaves the name out.
	people, err := s.creatorsOf(ctx, cred.CreatedBy)
	if err != nil {
		s.log.Error("token create: read its creator", "credential", cred.ID, "err", err)
	}
	return connect.NewResponse(&integrationsv1.CreateBotTokenResponse{Token: toProtoBotToken(cred, people), Secret: secret}), nil
}

// requireTokenGrants refuses, by name, a permission a bot token may not
// carry, and one the caller does not hold in the space: nobody gives a
// bot more than they have themselves.
func (s *Service) requireTokenGrants(ctx context.Context, spaceID string, grants []authctx.Action) error {
	for _, action := range grants {
		if !action.GrantableTo(authctx.CredentialBotToken) {
			return connect.NewError(connect.CodeInvalidArgument,
				fmt.Errorf("a bot token can't be allowed to %s", action.Describe()))
		}
	}
	held, err := s.spaces.HeldSpaceActions(ctx, spaceID)
	if err != nil {
		return err
	}
	for _, action := range grants {
		if !slices.Contains(held, action) {
			return connect.NewError(connect.CodePermissionDenied,
				fmt.Errorf("you can't give a bot permission to %s: you don't have it in this space", action.Describe()))
		}
	}
	return nil
}

// RevokeBotToken revokes a bot token. A bot left with no credential stays
// active; only DeactivateBot deactivates it.
func (s *Service) RevokeBotToken(ctx context.Context, req *connect.Request[integrationsv1.RevokeBotTokenRequest]) (*connect.Response[integrationsv1.RevokeBotTokenResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	notFound := connect.NewError(connect.CodeNotFound, errors.New("token not found"))
	if err := rowid.Require(req.Msg.TokenId, "token"); err != nil {
		return nil, err
	}
	creds, err := s.bots.Credentials(ctx, nil, []string{req.Msg.TokenId})
	if err != nil {
		return nil, err
	}
	if len(creds) != 1 || creds[0].Kind != authctx.CredentialBotToken {
		return nil, notFound
	}
	if err := s.bots.RevokeCredential(ctx, creds[0].ID); err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.RevokeBotTokenResponse{}), nil
}
