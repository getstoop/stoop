package integrations

import (
	"context"
	"fmt"

	"google.golang.org/protobuf/types/known/timestamppb"

	integrationsv1 "github.com/getstoop/stoop/gen/stoop/integrations/v1"
	"github.com/getstoop/stoop/internal/accesswire"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/pbtime"
)

// Wire shapes. Nothing here ever carries a token or a secret.

func toProtoIncoming(hook dbgen.IncomingWebhook, cred *Credential, people creators) *integrationsv1.IncomingWebhook {
	out := &integrationsv1.IncomingWebhook{
		Id: hook.ID, SpaceId: hook.SpaceID, ChannelId: hook.ChannelID, BotUserId: hook.BotUserID, Name: hook.Name,
		Enabled: hook.DisabledAt == nil && hook.CredentialID != nil, DisabledReason: hook.DisabledReason,
		CreatedAt: timestamppb.New(hook.CreatedAt), Creator: people.proto(hook.CreatedBy),
	}
	if hook.CredentialID == nil && hook.DisabledReason == "" {
		out.DisabledReason = "its token was revoked"
	}
	if cred != nil {
		out.Permissions = accesswire.ToProto(cred.Grants)
		out.Hint = cred.Hint
		out.LastUsedAt = pbtime.OrNil(cred.LastUsedAt)
	}
	return out
}

func (s *Service) protoIncoming(ctx context.Context, id string) (*integrationsv1.IncomingWebhook, error) {
	hook, err := s.incomingHook(ctx, id)
	if err != nil {
		return nil, err
	}
	list, err := s.protoIncomingList(ctx, []dbgen.IncomingWebhook{hook})
	if err != nil {
		return nil, err
	}
	return list[0], nil
}

// protoIncomingList joins each hook with its credential's grant and hint
// and with its creator.
func (s *Service) protoIncomingList(ctx context.Context, hooks []dbgen.IncomingWebhook) ([]*integrationsv1.IncomingWebhook, error) {
	var ids, creatorIDs []string
	for _, h := range hooks {
		if h.CredentialID != nil {
			ids = append(ids, *h.CredentialID)
		}
		creatorIDs = append(creatorIDs, h.CreatedBy)
	}
	people, err := s.creatorsOf(ctx, creatorIDs...)
	if err != nil {
		return nil, err
	}
	byID := map[string]*Credential{}
	if len(ids) > 0 {
		creds, err := s.bots.Credentials(ctx, nil, ids)
		if err != nil {
			return nil, fmt.Errorf("list hook credentials: %w", err)
		}
		for i := range creds {
			byID[creds[i].ID] = &creds[i]
		}
	}
	// A kick or a ban doesn't pass through this module, so the row can
	// still say on after the bot has gone; the sweep catches up, and the
	// list doesn't wait for it.
	in := map[string]bool{}
	out := make([]*integrationsv1.IncomingWebhook, len(hooks))
	for i, h := range hooks {
		var cred *Credential
		if h.CredentialID != nil {
			cred = byID[*h.CredentialID]
		}
		out[i] = toProtoIncoming(h, cred, people)
		if !out[i].Enabled {
			continue
		}
		key := h.SpaceID + "/" + h.BotUserID
		member, seen := in[key]
		if !seen {
			var err error
			if member, err = s.spaces.IsSpaceMember(ctx, h.BotUserID, h.SpaceID); err != nil {
				return nil, err
			}
			in[key] = member
		}
		if !member {
			out[i].Enabled = false
			out[i].DisabledReason = reasonBotRemoved
		}
	}
	return out, nil
}

func toProtoOutgoing(hook dbgen.OutgoingWebhook, people creators) *integrationsv1.OutgoingWebhook {
	out := &integrationsv1.OutgoingWebhook{
		Id: hook.ID, SpaceId: hook.SpaceID, Name: hook.Name, Url: hook.Url, EventTypes: hook.EventTypes,
		Enabled: hook.DisabledAt == nil, DisabledReason: hook.DisabledReason,
		CreatedAt: timestamppb.New(hook.CreatedAt), Sequence: hook.Sequence, Creator: people.proto(hook.CreatedBy),
	}
	if hook.ChannelID != nil {
		out.ChannelId = *hook.ChannelID
	}
	if hook.MentionUserID != nil {
		out.MentionUserId = *hook.MentionUserID
	}
	return out
}

// protoOutgoing is one outgoing hook with its creator.
func (s *Service) protoOutgoing(ctx context.Context, hook dbgen.OutgoingWebhook) (*integrationsv1.OutgoingWebhook, error) {
	people, err := s.creatorsOf(ctx, hook.CreatedBy)
	if err != nil {
		return nil, err
	}
	return toProtoOutgoing(hook, people), nil
}

func toProtoDelivery(row dbgen.WebhookDelivery) *integrationsv1.Delivery {
	return &integrationsv1.Delivery{
		Id: row.ID, WebhookId: row.WebhookID, EventType: row.EventType, Sequence: row.Sequence, Attempts: row.Attempts,
		StatusCode: row.StatusCode, Error: row.Error,
		CreatedAt: timestamppb.New(row.CreatedAt), FinishedAt: pbtime.OrNil(row.FinishedAt),
	}
}

func toProtoBot(bot Bot, creds []Credential, spaceIDs []string, people creators) *integrationsv1.Bot {
	out := &integrationsv1.Bot{
		Id: bot.ID, Username: bot.Username, DisplayName: bot.DisplayName, AvatarFileId: bot.AvatarFileID, Bio: bot.Bio,
		CreatedAt: timestamppb.New(bot.CreatedAt), SpaceIds: spaceIDs,
		Creator: people.proto(bot.CreatedBy), Stopped: bot.Stopped,
	}
	out.DeactivatedAt = pbtime.OrNil(bot.DeactivatedAt)
	for _, c := range creds {
		if c.HolderID == bot.ID && c.Kind == "bot_token" {
			out.Tokens = append(out.Tokens, toProtoBotToken(c, people))
		}
	}
	return out
}

func toProtoBotToken(cred Credential, people creators) *integrationsv1.BotToken {
	out := &integrationsv1.BotToken{
		Id: cred.ID, BotUserId: cred.HolderID, Name: cred.Name, Permissions: accesswire.ToProto(cred.Grants),
		CreatedAt: timestamppb.New(cred.CreatedAt), Hint: cred.Hint, Creator: people.proto(cred.CreatedBy),
	}
	out.LastUsedAt = pbtime.OrNil(cred.LastUsedAt)
	if len(cred.SpaceIDs) > 0 {
		out.SpaceId = cred.SpaceIDs[0]
	}
	return out
}

// protoBot is a bot with its tokens and the spaces it is in; people
// holds its creator and its tokens'.
func (s *Service) protoBot(ctx context.Context, bot Bot, creds []Credential, people creators) (*integrationsv1.Bot, error) {
	spaceIDs, err := s.spaces.ListSpaceIDs(ctx, bot.ID)
	if err != nil {
		return nil, fmt.Errorf("list bot spaces: %w", err)
	}
	return toProtoBot(bot, creds, spaceIDs, people), nil
}
