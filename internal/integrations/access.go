package integrations

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"connectrpc.com/connect"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/pbtime"
	"github.com/getstoop/stoop/internal/rowid"
)

// GetBotAccess: what a bot may do in the spaces the caller oversees, for
// its profile. A space's admins and owner see it for that space, a server
// admin for every space; nobody else sees a bot's permissions. Anything
// the caller may not see is left out, and a caller who may see nothing
// gets the same empty answer whatever the account is, so the call can't
// be used to tell bots from people or from accounts that don't exist.
//
// "Server admin" here is what ListBots asks of a caller: the role and a
// credential carrying instance.integrations.manage. A server admin whose
// token lacks it is judged like anyone else, by their role in each space,
// and sees only webhooks into channels they can read, as ListWebhooks
// shows them.

// overseesSpace is the action that marks a space's admins and owner: the
// role table gives it to admin and above, and a server admin holds it in
// every space.
const overseesSpace = authctx.MembersManage

func (s *Service) GetBotAccess(ctx context.Context, req *connect.Request[integrationsv1.GetBotAccessRequest]) (*connect.Response[integrationsv1.GetBotAccessResponse], error) {
	if err := s.ready(); err != nil {
		return nil, err
	}
	id, _ := authctx.From(ctx)
	if id.Kind == authctx.KindBot || id.Credential.Kind == authctx.CredentialIncomingHook || id.Credential.Kind == authctx.CredentialBotToken {
		return nil, connect.NewError(connect.CodePermissionDenied, errors.New("a bot can't read what bots may do"))
	}
	if err := rowid.Require(req.Msg.BotUserId, "user"); err != nil {
		return nil, err
	}
	empty := connect.NewResponse(&integrationsv1.GetBotAccessResponse{})
	bot, err := s.bots.GetBot(ctx, req.Msg.BotUserId)
	if connect.CodeOf(err) == connect.CodeNotFound {
		return empty, nil
	}
	if err != nil {
		return nil, err
	}
	serverAdmin := authctx.Allows(ctx, authctx.InstanceIntegrationsManage)
	spaceIDs, err := s.overseenSpaces(ctx, bot.ID, serverAdmin)
	if err != nil {
		return nil, err
	}
	if len(spaceIDs) == 0 && !serverAdmin {
		return empty, nil
	}
	spaces, err := s.botSpaceAccess(ctx, bot.ID, spaceIDs, serverAdmin)
	if err != nil {
		return nil, err
	}
	people, err := s.creatorsOf(ctx, bot.CreatedBy)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&integrationsv1.GetBotAccessResponse{Access: &integrationsv1.BotAccess{
		Creator: people.proto(bot.CreatedBy), Stopped: bot.Stopped,
		DeactivatedAt: pbtime.OrNil(bot.DeactivatedAt), Spaces: spaces,
	}}), nil
}

// overseenSpaces is the spaces the bot is in that the caller oversees and
// whose reading their credential covers. Unless serverAdmin, the caller's
// server role is set aside, so only their role in the space counts.
func (s *Service) overseenSpaces(ctx context.Context, botID string, serverAdmin bool) ([]string, error) {
	in, err := s.spaces.ListSpaceIDs(ctx, botID)
	if err != nil {
		return nil, fmt.Errorf("list bot spaces: %w", err)
	}
	judged := ctx
	if id, _ := authctx.From(ctx); !serverAdmin && id.Role == authctx.RoleAdmin {
		id.Role = authctx.RoleMember
		judged = authctx.WithIdentity(ctx, id)
	}
	var out []string
	for _, spaceID := range in {
		if !authctx.CoversSpace(ctx, authctx.SpaceRead, spaceID) {
			continue
		}
		held, err := s.spaces.HeldSpaceActions(judged, spaceID)
		if err != nil {
			return nil, err
		}
		if slices.Contains(held, overseesSpace) {
			out = append(out, spaceID)
		}
	}
	return out, nil
}

// botSpaceAccess is, for each space, the grants of the bot's tokens bound
// to it combined, and its incoming webhooks there that are on: for anyone
// but a server admin, only those into channels the caller can read.
func (s *Service) botSpaceAccess(ctx context.Context, botID string, spaceIDs []string, serverAdmin bool) ([]*integrationsv1.BotSpaceAccess, error) {
	if len(spaceIDs) == 0 {
		return nil, nil
	}
	creds, err := s.bots.Credentials(ctx, []string{botID}, nil)
	if err != nil {
		return nil, err
	}
	out := make([]*integrationsv1.BotSpaceAccess, 0, len(spaceIDs))
	for _, spaceID := range spaceIDs {
		var grants []authctx.Action
		for _, cred := range creds {
			if cred.Kind != authctx.CredentialBotToken || !slices.Contains(cred.SpaceIDs, spaceID) {
				continue
			}
			for _, action := range cred.Grants {
				if !slices.Contains(grants, action) {
					grants = append(grants, action)
				}
			}
		}
		slices.Sort(grants)
		access := &integrationsv1.BotSpaceAccess{SpaceId: spaceID, Permissions: accesswire.ToProto(grants)}
		hooks, err := s.readableHooks(ctx, spaceID, serverAdmin)
		if err != nil {
			return nil, fmt.Errorf("list hooks: %w", err)
		}
		for _, hook := range hooks {
			if hook.BotUserID == botID && hook.DisabledAt == nil && hook.CredentialID != nil {
				access.Webhooks = append(access.Webhooks, &integrationsv1.BotHookAccess{ChannelId: hook.ChannelID, Name: hook.Name})
			}
		}
		out = append(out, access)
	}
	return out, nil
}

// readableHooks is a space's incoming hooks as the caller may see them:
// every one for a server admin, otherwise none into a private channel
// they are not in (as spaceHooks lists them).
func (s *Service) readableHooks(ctx context.Context, spaceID string, serverAdmin bool) ([]dbgen.IncomingWebhook, error) {
	if serverAdmin {
		return s.q.ListIncomingWebhooksBySpace(ctx, spaceID)
	}
	return s.q.ListIncomingWebhooksBySpaceForReader(ctx, dbgen.ListIncomingWebhooksBySpaceForReaderParams{
		SpaceID: spaceID, UserID: authctx.UserID(ctx),
	})
}
