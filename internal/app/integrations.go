package app

import (
	"context"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/integrations"
)

// Adapters behind the integrations module's ports.

// botIdentities adapts auth's bot accounts onto the port.
type botIdentities struct{ auth *auth.Service }

func (b botIdentities) CreateBot(ctx context.Context, username, displayName, createdBy string) (integrations.Bot, error) {
	bot, err := b.auth.CreateBot(ctx, username, displayName, createdBy)
	return toIntegrationsBot(bot), err
}

func (b botIdentities) GetBot(ctx context.Context, id string) (integrations.Bot, error) {
	bot, err := b.auth.GetBot(ctx, id)
	return toIntegrationsBot(bot), err
}

func (b botIdentities) ListBots(ctx context.Context) ([]integrations.Bot, error) {
	bots, err := b.auth.ListBots(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]integrations.Bot, len(bots))
	for i, bot := range bots {
		out[i] = toIntegrationsBot(bot)
	}
	return out, nil
}

func (b botIdentities) UpdateBot(ctx context.Context, id string, username, displayName, bio *string) (integrations.Bot, error) {
	bot, err := b.auth.UpdateBot(ctx, id, username, displayName, bio)
	return toIntegrationsBot(bot), err
}

func (b botIdentities) DeactivateBot(ctx context.Context, id string) error {
	return b.auth.DeactivateBot(ctx, id)
}

func (b botIdentities) MintCredential(ctx context.Context, req integrations.MintRequest) (integrations.Credential, string, error) {
	cred, secret, err := b.auth.MintCredential(ctx, auth.MintBotCredential{
		HolderID: req.HolderID, Name: req.Name, Grants: req.Grants,
		SpaceID: req.SpaceID, MemberSince: req.MemberSince, CreatedBy: req.CreatedBy,
	})
	return toIntegrationsCredential(cred), secret, err
}

func (b botIdentities) RevokeCredential(ctx context.Context, id string) error {
	return b.auth.RevokeCredential(ctx, id)
}

func (b botIdentities) DeleteDeadTokens(ctx context.Context, botID string) error {
	return b.auth.DeleteDeadTokens(ctx, botID)
}

func (b botIdentities) SweepDeadTokens(ctx context.Context) (int, error) {
	return b.auth.SweepDeadTokens(ctx)
}

func (b botIdentities) Credentials(ctx context.Context, holderIDs, ids []string) ([]integrations.Credential, error) {
	creds, err := b.auth.BotCredentials(ctx, holderIDs, ids)
	if err != nil {
		return nil, err
	}
	out := make([]integrations.Credential, len(creds))
	for i, c := range creds {
		out[i] = toIntegrationsCredential(c)
	}
	return out, nil
}

func (b botIdentities) People(ctx context.Context, ids []string) (map[string]integrations.Person, error) {
	users, err := b.auth.GetPublicUsers(ctx, ids)
	if err != nil {
		return nil, err
	}
	out := make(map[string]integrations.Person, len(users))
	for _, user := range users {
		out[user.ID] = integrations.Person{
			ID: user.ID, Username: user.Username, DisplayName: user.DisplayName,
			AvatarFileID: user.AvatarFileID, Kind: user.Kind, Deleted: user.Deleted,
			Deactivated: user.Deactivated && !user.Deleted,
		}
	}
	return out, nil
}

func toIntegrationsBot(b auth.Bot) integrations.Bot {
	return integrations.Bot{
		ID: b.ID, Username: b.Username, DisplayName: b.DisplayName, AvatarFileID: b.AvatarFileID, Bio: b.Bio,
		CreatedAt: b.CreatedAt, DeactivatedAt: b.DeactivatedAt, CreatedBy: b.CreatedBy, Stopped: b.Stopped,
	}
}

func toIntegrationsCredential(c auth.BotCredential) integrations.Credential {
	return integrations.Credential{
		ID: c.ID, HolderID: c.HolderID, Name: c.Name, Grants: c.Grants,
		SpaceIDs: c.SpaceIDs, Hint: c.Hint, CreatedAt: c.CreatedAt, LastUsedAt: c.LastUsedAt,
		CreatedBy: c.CreatedBy,
	}
}
