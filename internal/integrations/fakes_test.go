package integrations

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// The ports, faked: auth and chat are other modules. Rows the hook
// tables reference are inserted directly.

type fakeBots struct {
	pool  *pgxpool.Pool
	creds map[string]Credential
	bots  map[string]Bot
	// failGet, when set, is what GetBot returns.
	failGet error
	// failPeople, when set, is what People returns.
	failPeople error
	// onGet, when set, runs at each GetBot.
	onGet func()
}

func newFakeBots(pool *pgxpool.Pool) *fakeBots {
	return &fakeBots{pool: pool, creds: map[string]Credential{}, bots: map[string]Bot{}}
}

func (f *fakeBots) CreateBot(ctx context.Context, username, displayName, createdBy string) (Bot, error) {
	for _, bot := range f.bots {
		if bot.Username == username {
			return Bot{}, connect.NewError(connect.CodeAlreadyExists, errors.New("username is taken"))
		}
	}
	id := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO users (id, username, display_name, role, kind, created_by) VALUES ($1, $2, $3, 'member', 'bot', $4)`, id, username, displayName, createdBy); err != nil {
		return Bot{}, err
	}
	bot := Bot{ID: id, Username: username, DisplayName: displayName, CreatedBy: createdBy}
	f.bots[id] = bot
	return bot, nil
}

func (f *fakeBots) GetBot(_ context.Context, id string) (Bot, error) {
	if f.onGet != nil {
		f.onGet()
	}
	if f.failGet != nil {
		return Bot{}, f.failGet
	}
	bot, ok := f.bots[id]
	if !ok {
		return Bot{}, connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
	}
	return bot, nil
}

func (f *fakeBots) ListBots(context.Context) ([]Bot, error) {
	var out []Bot
	for _, bot := range f.bots {
		out = append(out, bot)
	}
	return out, nil
}

func (f *fakeBots) UpdateBot(_ context.Context, id string, username, displayName, bio *string) (Bot, error) {
	bot := f.bots[id]
	if username != nil {
		bot.Username = *username
	}
	if displayName != nil {
		bot.DisplayName = *displayName
	}
	if bio != nil {
		bot.Bio = *bio
	}
	f.bots[id] = bot
	return bot, nil
}

// DeactivateBot revokes everything the bot holds, as auth does.
func (f *fakeBots) DeactivateBot(ctx context.Context, id string) error {
	bot := f.bots[id]
	now := bot.CreatedAt
	bot.DeactivatedAt = &now
	f.bots[id] = bot
	for _, credential := range f.creds {
		if credential.HolderID == id {
			if err := f.RevokeCredential(ctx, credential.ID); err != nil {
				return err
			}
		}
	}
	return nil
}

// MintCredential applies auth's grant rules: at least one, each grantable
// to a bot token.
func (f *fakeBots) MintCredential(ctx context.Context, req MintRequest) (Credential, string, error) {
	if len(req.Grants) == 0 {
		return Credential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("choose at least one permission"))
	}
	for _, action := range req.Grants {
		if !action.GrantableTo(authctx.CredentialBotToken) {
			return Credential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("not grantable"))
		}
	}
	if bot := f.bots[req.HolderID]; bot.DeactivatedAt != nil {
		return Credential{}, "", connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
	}
	id := uuid.NewString()
	if _, err := f.pool.Exec(ctx, `INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants) VALUES ($1, $2, 'bot_token', $3, $4, '{}')`,
		id, req.HolderID, []byte(id), req.Name); err != nil {
		return Credential{}, "", err
	}
	credential := Credential{
		ID: id, HolderID: req.HolderID, Name: req.Name, Grants: req.Grants, SpaceIDs: []string{req.SpaceID}, Hint: id[len(id)-4:],
	}
	f.creds[id] = credential
	return credential, "stp_bot_" + id, nil
}

func (f *fakeBots) RevokeCredential(ctx context.Context, id string) error {
	if _, ok := f.creds[id]; !ok {
		return connect.NewError(connect.CodeNotFound, errors.New("credential not found"))
	}
	delete(f.creds, id)
	_, err := f.pool.Exec(ctx, `DELETE FROM credentials WHERE id = $1`, id)
	return err
}

// DeleteDeadTokens deletes the bot's tokens left with no space, as auth's
// does once a membership's end has taken their bound.
func (f *fakeBots) DeleteDeadTokens(ctx context.Context, botID string) error {
	_, err := f.deleteDeadTokens(ctx, botID)
	return err
}

func (f *fakeBots) SweepDeadTokens(ctx context.Context) (int, error) {
	return f.deleteDeadTokens(ctx, "")
}

// deleteDeadTokens is both: the bot's, or with "" every bot's.
func (f *fakeBots) deleteDeadTokens(ctx context.Context, botID string) (int, error) {
	deleted := 0
	for id, credential := range f.creds {
		if (botID == "" || credential.HolderID == botID) && len(credential.SpaceIDs) == 0 {
			if err := f.RevokeCredential(ctx, id); err != nil {
				return deleted, err
			}
			deleted++
		}
	}
	return deleted, nil
}

func (f *fakeBots) Credentials(_ context.Context, holderIDs, ids []string) ([]Credential, error) {
	var out []Credential
	for _, credential := range f.creds {
		if len(ids) > 0 && !contains(ids, credential.ID) {
			continue
		}
		if len(ids) == 0 && len(holderIDs) > 0 && !contains(holderIDs, credential.HolderID) {
			continue
		}
		out = append(out, credential)
	}
	return out, nil
}

// People reads the accounts from the database, as auth would.
func (f *fakeBots) People(ctx context.Context, ids []string) (map[string]Person, error) {
	if f.failPeople != nil {
		return nil, f.failPeople
	}
	rows, err := f.pool.Query(ctx, `SELECT id::text, username, display_name FROM users WHERE id = ANY($1::uuid[])`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Person{}
	for rows.Next() {
		person := Person{Kind: authctx.KindPerson}
		if err := rows.Scan(&person.ID, &person.Username, &person.DisplayName); err != nil {
			return nil, err
		}
		out[person.ID] = person
	}
	return out, rows.Err()
}

func contains(list []string, want string) bool {
	for _, item := range list {
		if item == want {
			return true
		}
	}
	return false
}

type fakeSpaces struct {
	pool    *pgxpool.Pool
	channel map[string]string
	// held, when set, is what HeldSpaceActions answers; unset, every
	// space action, as for a server admin.
	held []authctx.Action
}

func (f *fakeSpaces) ChannelSpace(_ context.Context, channelID string) (string, error) {
	sp, ok := f.channel[channelID]
	if !ok {
		return "", connect.NewError(connect.CodeNotFound, errors.New("channel not found"))
	}
	return sp, nil
}
func (f *fakeSpaces) SpaceName(context.Context, string) (string, error) { return "Porch", nil }
func (f *fakeSpaces) AddBotMember(ctx context.Context, spaceID, userID string) error {
	_, err := f.pool.Exec(ctx, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') ON CONFLICT DO NOTHING`, spaceID, userID)
	return err
}
func (f *fakeSpaces) RemoveBotMember(ctx context.Context, spaceID, userID string) error {
	tag, err := f.pool.Exec(ctx, `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, userID)
	if err == nil && tag.RowsAffected() == 0 {
		return connect.NewError(connect.CodeNotFound, errors.New("the bot is not a member of that space"))
	}
	return err
}
func (f *fakeSpaces) ListSpaceIDs(ctx context.Context, userID string) ([]string, error) {
	rows, err := f.pool.Query(ctx, `SELECT space_id FROM space_members WHERE user_id = $1 ORDER BY space_id`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (f *fakeSpaces) Member(_ context.Context, spaceID, userID string) (*chatv1.Member, error) {
	return &chatv1.Member{UserId: userID, Username: "member-" + userID[:4], Role: chatv1.SpaceRole_SPACE_ROLE_MEMBER}, nil
}
func (f *fakeSpaces) HeldSpaceActions(context.Context, string) ([]authctx.Action, error) {
	if f.held != nil {
		return f.held, nil
	}
	var all []authctx.Action
	for _, action := range authctx.AllActions() {
		if action.OnSpace() {
			all = append(all, action)
		}
	}
	return all, nil
}
func (f *fakeSpaces) MemberSince(ctx context.Context, userID, spaceID string) (time.Time, bool, error) {
	var joined time.Time
	err := f.pool.QueryRow(ctx, `SELECT joined_at FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, userID).Scan(&joined)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	return joined, err == nil, err
}
func (f *fakeSpaces) IsSpaceMember(ctx context.Context, userID, spaceID string) (bool, error) {
	var ok bool
	err := f.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM space_members WHERE space_id = $1 AND user_id = $2)`, spaceID, userID).Scan(&ok)
	return ok, err
}

type fakePolicy struct {
	outgoing, private bool
	// failOutgoing and failPublicURL, when set, are what those reads return.
	failOutgoing, failPublicURL error
}

func (p *fakePolicy) WebhooksOutgoing(context.Context) (bool, error) {
	return p.outgoing, p.failOutgoing
}
func (p *fakePolicy) WebhooksAllowPrivateTargets(context.Context) (bool, error) {
	return p.private, nil
}
func (p *fakePolicy) PublicURL(context.Context) (string, error) {
	return "https://stoop.example.com", p.failPublicURL
}
