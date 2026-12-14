package integrations

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"connectrpc.com/connect"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

// Incoming hooks: a credential in a URL that posts into one channel as
// its bot. See docs/architecture/integrations.md → Incoming.

const (
	maxHooksPerSpace = 20
	maxHookNameRunes = 50
	// reasonBotRemoved is why a hook is off once its bot has left the
	// space; a hook never widens where a bot works, so it can't post.
	reasonBotRemoved = "the bot was removed from this space"
)

func (s *Service) CreateIncoming(ctx context.Context, req *connect.Request[integrationsv1.CreateIncomingRequest]) (*connect.Response[integrationsv1.CreateIncomingResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	if on, err := s.policy.WebhooksIncoming(ctx); err != nil {
		return nil, err
	} else if !on {
		return nil, connect.NewError(connect.CodeUnavailable, errors.New("incoming webhooks are turned off on this server"))
	}
	name, err := hookName(req.Msg.Name)
	if err != nil {
		return nil, err
	}
	spaceID, err := s.spaces.ChannelSpace(ctx, req.Msg.ChannelId)
	if err != nil {
		return nil, err
	}
	n, err := s.q.CountIncomingWebhooksBySpace(ctx, spaceID)
	if err != nil {
		return nil, fmt.Errorf("count hooks: %w", err)
	}
	if n >= maxHooksPerSpace {
		return nil, connect.NewError(connect.CodeResourceExhausted,
			fmt.Errorf("a space holds at most %d incoming webhooks", maxHooksPerSpace))
	}

	// A hook never widens where a bot works: an existing bot must already
	// be in the space; a new bot is made a member of it, and nothing else.
	var bot Bot
	newBot := req.Msg.BotUserId == ""
	if !newBot {
		bot, err = s.activeBot(ctx, req.Msg.BotUserId,
			apierr.Field(connect.CodeFailedPrecondition, "bot_user_id", errors.New("that bot is deactivated")))
		if err != nil {
			return nil, err
		}
		if err := s.requireBotMember(ctx, bot.ID, spaceID, apierr.Field(connect.CodeFailedPrecondition, "bot_user_id",
			errors.New("that bot isn't in this space; add it from Server admin → Integrations first"))); err != nil {
			return nil, err
		}
	} else if bot, err = s.newBotNamed(ctx, name); err != nil {
		return nil, err
	}

	var credID string
	created, joinedChannel := false, false
	defer func() {
		if !created {
			undo := context.WithoutCancel(ctx)
			if joinedChannel {
				s.undoBotInChannel(undo, req.Msg.ChannelId, bot.ID)
			}
			s.undoCreateIncoming(undo, bot.ID, credID, newBot)
		}
	}()
	if newBot {
		if err := s.spaces.AddBotMember(ctx, spaceID, bot.ID); err != nil {
			return nil, err
		}
	}
	// A hook into a private channel puts its bot in that channel.
	if joinedChannel, err = s.spaces.AddBotToChannel(ctx, req.Msg.ChannelId, bot.ID); err != nil {
		return nil, err
	}
	cred, secret, err := s.bots.MintCredential(ctx, MintRequest{
		HolderID: bot.ID, Kind: authctx.CredentialIncomingHook, Name: name,
		Grants: hookGrants(req.Msg.NotifyEntireChannel), ChannelID: req.Msg.ChannelId, CreatedBy: authctx.UserID(ctx),
	})
	if err != nil {
		return nil, err
	}
	credID = cred.ID
	// The URL comes before the row, so nothing can fail once the hook exists.
	url, err := s.hookURL(ctx, secret)
	if err != nil {
		return nil, err
	}
	row, err := s.q.CreateIncomingWebhook(ctx, dbgen.CreateIncomingWebhookParams{
		ID: rowid.New(), SpaceID: spaceID, ChannelID: req.Msg.ChannelId, BotUserID: bot.ID,
		CredentialID: &cred.ID, Name: name, CreatedBy: authctx.UserID(ctx),
	})
	if err != nil {
		return nil, fmt.Errorf("create hook: %w", err)
	}
	created = true
	// A hook made at the same moment for the same bot may have failed and
	// taken the bot back out before this one's row existed; put it back.
	if _, err := s.spaces.AddBotToChannel(ctx, req.Msg.ChannelId, bot.ID); err != nil {
		s.log.Error("hook create: keep the bot in its channel", "bot", bot.ID, "err", err)
	}
	// The hook exists: a failed read of its creator's name leaves it out.
	people, err := s.creatorsOf(ctx, row.CreatedBy)
	if err != nil {
		s.log.Error("hook create: read its creator", "hook", row.ID, "err", err)
	}
	return connect.NewResponse(&integrationsv1.CreateIncomingResponse{
		Webhook: toProtoIncoming(row, &cred, people), Url: url,
	}), nil
}

func (s *Service) UpdateIncoming(ctx context.Context, req *connect.Request[integrationsv1.UpdateIncomingRequest]) (*connect.Response[integrationsv1.UpdateIncomingResponse], error) {
	if err := s.requireManageWired(ctx); err != nil {
		return nil, err
	}
	hook, err := s.incomingHook(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if req.Msg.Name != nil {
		name, err := hookName(*req.Msg.Name)
		if err != nil {
			return nil, err
		}
		if err := s.q.RenameIncomingWebhook(ctx, dbgen.RenameIncomingWebhookParams{ID: hook.ID, Name: name}); err != nil {
			return nil, fmt.Errorf("rename hook: %w", err)
		}
	}
	if req.Msg.NotifyEntireChannel != nil {
		if hook.CredentialID == nil {
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this hook's token was revoked; rotate it first"))
		}
		if err := s.bots.SetCredentialGrants(ctx, *hook.CredentialID, hookGrants(*req.Msg.NotifyEntireChannel)); err != nil {
			return nil, err
		}
	}
	if req.Msg.Enabled != nil {
		if *req.Msg.Enabled {
			if _, err := s.activeBot(ctx, hook.BotUserID, errHookBotDeactivated()); err != nil {
				return nil, err
			}
			// Adding the bot back to the space is the admin's explicit act.
			if err := s.requireBotMember(ctx, hook.BotUserID, hook.SpaceID, connect.NewError(connect.CodeFailedPrecondition,
				errors.New("the bot isn't in this space; add it back from Server admin → Integrations first"))); err != nil {
				return nil, err
			}
		}
		switch {
		case *req.Msg.Enabled && hook.CredentialID == nil:
			return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this hook's token was revoked; rotate it to re-enable"))
		case *req.Msg.Enabled:
			err = s.q.EnableIncomingWebhook(ctx, hook.ID)
		default:
			err = s.q.DisableIncomingWebhook(ctx, dbgen.DisableIncomingWebhookParams{ID: hook.ID, DisabledReason: "turned off by an admin"})
		}
		if err != nil {
			return nil, fmt.Errorf("update hook: %w", err)
		}
	}
	out, err := s.protoIncoming(ctx, hook.ID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.UpdateIncomingResponse{Webhook: out}), nil
}

// undoBotInChannel takes a bot back out of the private channel a failed
// hook put it in, unless another hook posts there as the same bot: one
// made at the same moment would have found the bot already in and needs
// it to stay.
func (s *Service) undoBotInChannel(ctx context.Context, channelID, botID string) {
	others, err := s.q.CountIncomingWebhooksForBotInChannel(ctx, dbgen.CountIncomingWebhooksForBotInChannelParams{
		ChannelID: channelID, BotUserID: botID,
	})
	if err != nil {
		s.log.Error("undo hook create: count the bot's hooks in the channel", "bot", botID, "err", err)
		return
	}
	if others > 0 {
		return
	}
	if err := s.spaces.RemoveBotFromChannel(ctx, channelID, botID); err != nil {
		s.log.Error("undo hook create: take bot out of channel", "bot", botID, "err", err)
	}
}

// undoCreateIncoming takes back what a failed CreateIncoming did: the
// credential, and a bot it made, which it deactivates because this call
// made it, not because it holds nothing. It logs what it can't.
func (s *Service) undoCreateIncoming(ctx context.Context, botID, credID string, newBot bool) {
	if credID != "" {
		if err := s.bots.RevokeCredential(ctx, credID); err != nil && connect.CodeOf(err) != connect.CodeNotFound {
			s.log.Error("undo hook create: revoke credential", "credential", credID, "err", err)
		}
	}
	if !newBot {
		return
	}
	if err := s.bots.DeactivateBot(ctx, botID); err != nil {
		s.log.Error("undo hook create: deactivate the bot it made", "bot", botID, "err", err)
	}
}

// deleteIncoming removes the hook and its credential. The bot stays
// active, with or without credentials.
func (s *Service) deleteIncoming(ctx context.Context, hook dbgen.IncomingWebhook) error {
	if _, err := s.q.DeleteIncomingWebhook(ctx, hook.ID); err != nil {
		return fmt.Errorf("delete hook: %w", err)
	}
	if hook.CredentialID != nil {
		if err := s.bots.RevokeCredential(ctx, *hook.CredentialID); err != nil && connect.CodeOf(err) != connect.CodeNotFound {
			return err
		}
	}
	return nil
}

// rotateIncoming mints a new token with the old one's grant and revokes
// the old one. The hook stays on or off as it was. A hook whose token is
// already gone has no grant to copy and comes back post-only.
func (s *Service) rotateIncoming(ctx context.Context, hook dbgen.IncomingWebhook) (string, error) {
	if _, err := s.activeBot(ctx, hook.BotUserID, errHookBotDeactivated()); err != nil {
		return "", err
	}
	grants := hookGrants(false)
	if hook.CredentialID != nil {
		creds, err := s.bots.Credentials(ctx, nil, []string{*hook.CredentialID})
		if err != nil {
			return "", err
		}
		if len(creds) == 1 {
			grants = creds[0].Grants
		}
	}
	cred, secret, err := s.bots.MintCredential(ctx, MintRequest{
		HolderID: hook.BotUserID, Kind: authctx.CredentialIncomingHook, Name: hook.Name,
		Grants: grants, ChannelID: hook.ChannelID, CreatedBy: authctx.UserID(ctx),
	})
	if err != nil {
		return "", err
	}
	url, err := s.hookURL(ctx, secret)
	if err == nil {
		err = s.q.SetIncomingWebhookCredential(ctx, dbgen.SetIncomingWebhookCredentialParams{ID: hook.ID, CredentialID: &cred.ID})
	}
	if err != nil {
		_ = s.bots.RevokeCredential(ctx, cred.ID)
		return "", fmt.Errorf("rotate hook: %w", err)
	}
	if hook.CredentialID != nil {
		if err := s.bots.RevokeCredential(ctx, *hook.CredentialID); err != nil && connect.CodeOf(err) != connect.CodeNotFound {
			return "", err
		}
	}
	return url, nil
}

// errHookBotDeactivated refuses work on a hook whose bot is deactivated.
func errHookBotDeactivated() error {
	return connect.NewError(connect.CodeFailedPrecondition, errors.New("this hook's bot is deactivated; make a new hook"))
}

// disableHooksOfBotInSpace turns off the bot's incoming hooks in a space
// it has left, keeping their configuration for when it is back.
func (s *Service) disableHooksOfBotInSpace(ctx context.Context, spaceID, botID string) error {
	hooks, err := s.q.ListIncomingWebhooksBySpace(ctx, spaceID)
	if err != nil {
		return fmt.Errorf("list hooks: %w", err)
	}
	for _, h := range hooks {
		if h.BotUserID != botID || h.DisabledAt != nil {
			continue
		}
		if err := s.q.DisableIncomingWebhook(ctx, dbgen.DisableIncomingWebhookParams{ID: h.ID, DisabledReason: reasonBotRemoved}); err != nil {
			return fmt.Errorf("disable hook: %w", err)
		}
	}
	return nil
}

// newBotNamed creates a bot for a hook, deriving a free username.
func (s *Service) newBotNamed(ctx context.Context, name string) (Bot, error) {
	base := botUsername(name)
	for i := 0; i < 20; i++ {
		username := base
		if i > 0 {
			username = fmt.Sprintf("%s_%d", base[:min(len(base), 29)], i+1)
		}
		bot, err := s.bots.CreateBot(ctx, username, name, authctx.UserID(ctx))
		if connect.CodeOf(err) == connect.CodeAlreadyExists {
			continue
		}
		return bot, err
	}
	return Bot{}, apierr.Field(connect.CodeAlreadyExists, "name", errors.New("pick a different name; every username like it is taken"))
}

// botUsername derives a handle from a hook's name.
func botUsername(name string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(name) {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_':
			b.WriteRune(r)
		case r == ' ' || r == '-' || r == '.':
			b.WriteRune('_')
		}
	}
	out := strings.Trim(b.String(), "_")
	for strings.Contains(out, "__") {
		out = strings.ReplaceAll(out, "__", "_")
	}
	if len(out) > 32 {
		out = out[:32]
	}
	if len(out) < 3 {
		out = strings.Trim(out+"_bot", "_")
	}
	return out
}

func hookGrants(notifyEntireChannel bool) []authctx.Action {
	if notifyEntireChannel {
		return []authctx.Action{authctx.MessagesPost, authctx.MessagesNotifyEntireChannel}
	}
	return []authctx.Action{authctx.MessagesPost}
}

// hookName is the rule for an incoming or outgoing hook's name; every
// request that carries one calls the field "name".
func hookName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || utf8.RuneCountInString(name) > maxHookNameRunes {
		return "", apierr.Field(connect.CodeInvalidArgument, "name",
			fmt.Errorf("a webhook's name must be 1-%d characters", maxHookNameRunes))
	}
	return name, nil
}

func (s *Service) hookURL(ctx context.Context, secret string) (string, error) {
	base, err := s.policy.PublicURL(ctx)
	if err != nil {
		return "", err
	}
	return strings.TrimRight(base, "/") + "/hooks/" + secret, nil
}

func (s *Service) incomingHook(ctx context.Context, id string) (dbgen.IncomingWebhook, error) {
	if err := rowid.Require(id, "webhook"); err != nil {
		return dbgen.IncomingWebhook{}, err
	}
	hook, err := s.q.GetIncomingWebhook(ctx, id)
	if err != nil {
		return dbgen.IncomingWebhook{}, apierr.NotFoundOr(fmt.Errorf("get hook: %w", err), "webhook")
	}
	return hook, nil
}
