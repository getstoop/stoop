package auth

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

// Bots: accounts of kind bot and the credentials they hold. Exposed to the
// integrations module through its BotIdentities port; authorisation is the
// caller's job. See docs/architecture/integrations.md.

const (
	botTokenPrefix  = "stp_bot_"
	hookTokenPrefix = "stp_hook_"
)

// Bot is a bot account as other modules see it.
type Bot struct {
	ID            string
	Username      string
	DisplayName   string
	AvatarFileID  string
	Bio           string
	CreatedAt     time.Time
	DeactivatedAt *time.Time
	// CreatedBy is the server admin who made the bot.
	CreatedBy string
	// Stopped: not deactivated, and not running because its creator is
	// deactivated.
	Stopped bool
}

// BotCredential is a bot token or hook token, never its secret.
type BotCredential struct {
	ID         string
	HolderID   string
	Kind       authctx.CredentialKind
	Name       string
	Grants     []authctx.Action
	SpaceIDs   []string
	ChannelIDs []string
	Hint       string
	CreatedAt  time.Time
	LastUsedAt *time.Time
	// CreatedBy is who minted it; "" when that account's row is gone.
	CreatedBy string
}

// MintBotCredential describes a credential to mint. A hook is bounded to
// ChannelID, a bot token to SpaceID; each names exactly one. A bot token
// also names the membership it was checked against, by when the bot
// joined (MemberSince): the mint fails if that membership has ended.
type MintBotCredential struct {
	HolderID    string
	Kind        authctx.CredentialKind
	Name        string
	Grants      []authctx.Action
	ChannelID   string
	SpaceID     string
	MemberSince time.Time
	CreatedBy   string
}

// CreateBot makes a bot whose creator is createdBy, who must be an
// active server admin. The roster lock orders it against a demotion, so
// no bot is made by someone who has just stopped being one.
func (s *Service) CreateBot(ctx context.Context, username, displayName, createdBy string) (Bot, error) {
	if _, err := uuid.Parse(createdBy); err != nil {
		return Bot{}, errCreatorNotAdmin
	}
	username, err := usernameFrom(username)
	if err != nil {
		return Bot{}, err
	}
	displayName, err = displayNameFrom(displayName)
	if err != nil {
		return Bot{}, err
	}
	id := rowid.New()
	var created dbgen.User
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if err := qtx.LockAdminRoster(ctx); err != nil {
			return fmt.Errorf("lock admin roster: %w", err)
		}
		var err error
		created, err = qtx.CreateBot(ctx, dbgen.CreateBotParams{ID: id, Username: username, DisplayName: displayName, CreatedBy: createdBy})
		return err
	})
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return Bot{}, errCreatorNotAdmin
	case db.HasCode(err, db.UniqueViolation):
		return Bot{}, apierr.Field(connect.CodeAlreadyExists, "username", errors.New("username is taken"))
	case err != nil:
		return Bot{}, fmt.Errorf("create bot: %w", err)
	}
	// Just made by an active admin: it runs.
	return toBot(created, true), nil
}

// botsFrom turns bot rows into Bots, reading whether each runs.
func (s *Service) botsFrom(ctx context.Context, rows []dbgen.User) ([]Bot, error) {
	ids := make([]string, len(rows))
	for i, u := range rows {
		ids[i] = u.ID
	}
	standing, err := s.q.GetUsersByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("read whether bots run: %w", err)
	}
	runs := make(map[string]bool, len(standing))
	for _, row := range standing {
		runs[row.ID] = row.Runs
	}
	out := make([]Bot, len(rows))
	for i, u := range rows {
		out[i] = toBot(u, runs[u.ID])
	}
	return out, nil
}

func (s *Service) GetBot(ctx context.Context, id string) (Bot, error) {
	if err := rowid.Require(id, "bot"); err != nil {
		return Bot{}, err
	}
	u, err := s.q.GetUserByID(ctx, id)
	// Only a missing row is "not found": a failed read is an error, so a
	// caller can tell a bot that is gone from one it could not read.
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return Bot{}, fmt.Errorf("get bot: %w", err)
	}
	if err != nil || u.Kind != string(authctx.KindBot) {
		return Bot{}, connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
	}
	bots, err := s.botsFrom(ctx, []dbgen.User{u})
	if err != nil {
		return Bot{}, err
	}
	return bots[0], nil
}

func (s *Service) ListBots(ctx context.Context) ([]Bot, error) {
	rows, err := s.q.ListBots(ctx)
	if err != nil {
		return nil, fmt.Errorf("list bots: %w", err)
	}
	return s.botsFrom(ctx, rows)
}

// UpdateBot changes a bot's names and bio; a nil field is left alone.
// The bio takes the same one-line, 300-character shape as a person's.
func (s *Service) UpdateBot(ctx context.Context, id string, username, displayName, bio *string) (Bot, error) {
	if _, err := s.GetBot(ctx, id); err != nil {
		return Bot{}, err
	}
	current, err := s.q.GetUserByID(ctx, id)
	if err != nil {
		return Bot{}, apierr.NotFoundOr(err, "bot")
	}
	change, err := renameFrom(username, displayName)
	if err != nil {
		return Bot{}, err
	}
	text, err := profileText(bio, "bio", maxBioLen)
	if err != nil {
		return Bot{}, err
	}
	var renamed dbgen.User
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if renamed, err = change.apply(ctx, qtx, current); err != nil {
			return err
		}
		if text == nil {
			return nil
		}
		if _, err := qtx.UpdateUserProfile(ctx, dbgen.UpdateUserProfileParams{ID: id, Bio: text}); err != nil {
			return fmt.Errorf("update bio: %w", err)
		}
		return nil
	})
	if err != nil {
		return Bot{}, err
	}
	s.announceRename(ctx, current, renamed)
	return s.GetBot(ctx, id)
}

// IsBot answers files' avatar port: only a bot takes an admin-set avatar.
func (s *Service) IsBot(ctx context.Context, id string) (bool, error) {
	_, err := s.GetBot(ctx, id)
	if connect.CodeOf(err) == connect.CodeNotFound {
		return false, nil
	}
	return err == nil, err
}

// DeactivateBot deactivates the account and revokes everything it holds.
// It is permanent: SetAccountActive never reactivates a bot.
func (s *Service) DeactivateBot(ctx context.Context, id string) error {
	if _, err := s.GetBot(ctx, id); err != nil {
		return err
	}
	_, err := s.SetAccountActive(ctx, id, false)
	return err
}

// MintCredential mints a bot token or hook token and returns the secret,
// which is never stored.
func (s *Service) MintCredential(ctx context.Context, mint MintBotCredential) (cred BotCredential, secret string, err error) {
	var prefix string
	switch mint.Kind {
	case authctx.CredentialBotToken:
		prefix = botTokenPrefix
		if mint.SpaceID == "" || mint.ChannelID != "" || mint.MemberSince.IsZero() {
			return BotCredential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("a bot token is bounded to exactly one space"))
		}
	case authctx.CredentialIncomingHook:
		prefix = hookTokenPrefix
		if mint.ChannelID == "" || mint.SpaceID != "" {
			return BotCredential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("a hook is bounded to exactly one channel"))
		}
	default:
		return BotCredential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("not a bot credential kind"))
	}
	name := strings.TrimSpace(mint.Name)
	if name == "" || utf8.RuneCountInString(name) > maxTokenNameRunes {
		return BotCredential{}, "", apierr.Field(connect.CodeInvalidArgument, "name",
			fmt.Errorf("a credential's name must be 1-%d characters", maxTokenNameRunes))
	}
	if len(mint.Grants) == 0 {
		return BotCredential{}, "", connect.NewError(connect.CodeInvalidArgument, errors.New("choose at least one permission"))
	}
	grants := make([]string, 0, len(mint.Grants))
	has := map[authctx.Action]bool{}
	for _, action := range mint.Grants {
		if err := checkBotGrant(mint.Kind, action); err != nil {
			return BotCredential{}, "", err
		}
		has[action] = true
		grants = append(grants, string(action))
	}
	if err := checkGrantDependencies(has); err != nil {
		return BotCredential{}, "", err
	}

	secret, hash := newToken(prefix)
	credID := rowid.New()
	var row dbgen.Credential
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		var createdBy *string
		if mint.CreatedBy != "" {
			createdBy = &mint.CreatedBy
		}
		var err error
		row, err = qtx.CreateBotCredential(ctx, dbgen.CreateBotCredentialParams{
			ID: credID, HolderID: mint.HolderID, Kind: string(mint.Kind), TokenHash: hash, Name: name,
			Grants: grants, CreatedBy: createdBy, Hint: secret[len(secret)-4:],
		})
		if err != nil {
			if isBadReference(err) {
				return connect.NewError(connect.CodeNotFound, errors.New("bot not found"))
			}
			return apierr.NotFoundOr(err, "bot")
		}
		if mint.ChannelID != "" {
			if err := qtx.AddCredentialChannelBound(ctx, dbgen.AddCredentialChannelBoundParams{CredentialID: row.ID, ChannelID: mint.ChannelID}); err != nil {
				if isBadReference(err) {
					return connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("unknown channel %q", mint.ChannelID))
				}
				return fmt.Errorf("bound credential: %w", err)
			}
		}
		if mint.SpaceID != "" {
			if err := qtx.AddCredentialSpaceBound(ctx, dbgen.AddCredentialSpaceBoundParams{
				CredentialID: row.ID, SpaceID: mint.SpaceID, MemberID: mint.HolderID, MemberSince: mint.MemberSince,
			}); err != nil {
				// The membership it was checked against is gone, whether or
				// not the bot has been added back since.
				if isBadReference(err) {
					return errNotSpaceMember()
				}
				return fmt.Errorf("bound credential: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return BotCredential{}, "", err
	}
	return BotCredential{
		ID: row.ID, HolderID: row.HolderID, Kind: mint.Kind, Name: row.Name, Grants: mint.Grants,
		SpaceIDs: idList(mint.SpaceID), ChannelIDs: idList(mint.ChannelID),
		Hint: row.Hint, CreatedAt: row.CreatedAt, CreatedBy: deref(row.CreatedBy),
	}, secret, nil
}

// ChangeCredentialGrants adds and removes actions on a bot credential's
// grant in one statement, under the same rule for its kind as minting
// it, and leaves the rest of the grant as it is.
func (s *Service) ChangeCredentialGrants(ctx context.Context, id string, add, remove []authctx.Action) error {
	if err := rowid.Require(id, "credential"); err != nil {
		return err
	}
	found, err := s.q.GetBotCredentials(ctx, []string{id})
	if err != nil {
		return fmt.Errorf("look up credential: %w", err)
	}
	if len(found) == 0 {
		return connect.NewError(connect.CodeNotFound, errors.New("credential not found"))
	}
	adds := make([]string, 0, len(add))
	for _, action := range add {
		if err := checkBotGrant(authctx.CredentialKind(found[0].Kind), action); err != nil {
			return err
		}
		adds = append(adds, string(action))
	}
	removes := make([]string, 0, len(remove))
	for _, action := range remove {
		removes = append(removes, string(action))
	}
	changed, err := s.q.ChangeBotCredentialGrants(ctx, dbgen.ChangeBotCredentialGrantsParams{ID: id, Adds: adds, Removes: removes})
	if err != nil {
		return fmt.Errorf("change grants: %w", err)
	}
	if changed == 0 {
		return connect.NewError(connect.CodeNotFound, errors.New("credential not found"))
	}
	return nil
}

// RevokeCredential deletes a bot credential and announces it.
func (s *Service) RevokeCredential(ctx context.Context, id string) error {
	if err := rowid.Require(id, "credential"); err != nil {
		return err
	}
	rows, err := s.q.DeleteBotCredential(ctx, id)
	if err != nil {
		return fmt.Errorf("revoke credential: %w", err)
	}
	if len(rows) == 0 {
		return connect.NewError(connect.CodeNotFound, errors.New("credential not found"))
	}
	for _, r := range rows {
		s.announceRevoked(r.ID, r.HolderID)
		// A token with no space left lost it with the space or the
		// membership, and each of those already ended its calls there;
		// another space's token is the bot's to keep using.
		if r.Kind == string(authctx.CredentialBotToken) && r.SpaceID != nil && s.voice != nil {
			s.voice.EvictFromSpaceVoice(ctx, *r.SpaceID, r.HolderID)
		}
	}
	return nil
}

// BotToken is one bot token as a request with it would carry it: its
// grant and the space its bound still names (none once the membership it
// was minted under has ended), with the bot that holds it. found is
// false once it is revoked, and for any other kind of credential, and
// says nothing of whether the bot runs. A bot's reminder is prepared
// under it (its mentions); whether it posts is decided with
// RunningBotTokenIn.
func (s *Service) BotToken(ctx context.Context, id string) (authctx.Credential, string, bool, error) {
	creds, err := s.BotCredentials(ctx, nil, []string{id})
	if err != nil {
		return authctx.Credential{}, "", false, err
	}
	if len(creds) != 1 || creds[0].Kind != authctx.CredentialBotToken {
		return authctx.Credential{}, "", false, nil
	}
	found := creds[0]
	return authctx.Credential{
		ID: found.ID, Kind: found.Kind, Grants: found.Grants, Spaces: found.SpaceIDs,
	}, found.HolderID, true, nil
}

// RunningBotTokenIn is BotToken read in the caller's transaction tx, as
// that transaction sees it, and only while the bot runs (it is not
// deactivated and neither is its creator): found is false otherwise. A
// bot's reminder or event start line is judged with it under the
// channel's lock, in the transaction that posts it.
func (s *Service) RunningBotTokenIn(ctx context.Context, tx pgx.Tx, id string) (authctx.Credential, string, bool, error) {
	row, err := s.q.WithTx(tx).GetRunningBotToken(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return authctx.Credential{}, "", false, nil
	}
	if err != nil {
		return authctx.Credential{}, "", false, fmt.Errorf("read bot token: %w", err)
	}
	return authctx.Credential{
		ID: row.ID, Kind: authctx.CredentialBotToken, Grants: toActions(row.Grants), Spaces: row.BoundSpaces,
	}, row.HolderID, true, nil
}

// BotCredentials lists the given credentials, or with an empty ids every
// bot credential of the given holders (every bot's when both are empty).
func (s *Service) BotCredentials(ctx context.Context, holderIDs, ids []string) ([]BotCredential, error) {
	var rows []dbgen.ListBotCredentialsRow
	if len(ids) > 0 {
		got, err := s.q.GetBotCredentials(ctx, ids)
		if err != nil {
			return nil, fmt.Errorf("list credentials: %w", err)
		}
		for _, r := range got {
			rows = append(rows, dbgen.ListBotCredentialsRow(r))
		}
	} else {
		if holderIDs == nil {
			holderIDs = []string{}
		}
		var err error
		if rows, err = s.q.ListBotCredentials(ctx, holderIDs); err != nil {
			return nil, fmt.Errorf("list credentials: %w", err)
		}
	}
	out := make([]BotCredential, len(rows))
	for i, r := range rows {
		out[i] = BotCredential{
			ID: r.ID, HolderID: r.HolderID, Kind: authctx.CredentialKind(r.Kind), Name: r.Name,
			Grants: toActions(r.Grants), SpaceIDs: r.BoundSpaces, ChannelIDs: r.BoundChannels,
			Hint: r.Hint, CreatedAt: r.CreatedAt, LastUsedAt: r.LastUsedAt, CreatedBy: deref(r.CreatedBy),
		}
	}
	return out, nil
}

// errNotSpaceMember refuses a bot token for a space its bot is not in.
func errNotSpaceMember() error {
	return connect.NewError(connect.CodeFailedPrecondition,
		errors.New("the bot isn't a member of that space; add it to the space first"))
}

// DeleteDeadTokens deletes the holder's bot tokens that name no
// membership it holds: each ended with the membership it was minted under,
// which took its bound. A token of a membership held now is never touched,
// however late this runs. A person holds none, so it finds nothing.
func (s *Service) DeleteDeadTokens(ctx context.Context, holderID string) error {
	_, err := s.deleteDeadTokens(ctx, &holderID)
	return err
}

// SweepDeadTokens is DeleteDeadTokens for every bot at once, for the
// sweep, and reports how many it deleted.
func (s *Service) SweepDeadTokens(ctx context.Context) (int, error) {
	return s.deleteDeadTokens(ctx, nil)
}

// deleteDeadTokens is both: the holder's dead tokens, or with a nil
// holderID every bot's.
func (s *Service) deleteDeadTokens(ctx context.Context, holderID *string) (int, error) {
	rows, err := s.q.DeleteDeadBotTokens(ctx, holderID)
	if err != nil {
		return 0, fmt.Errorf("delete dead tokens: %w", err)
	}
	// Each stopped working when its membership ended; the removal put the
	// bot out of that space's voice.
	for _, r := range rows {
		s.announceRevoked(r.ID, r.HolderID)
	}
	return len(rows), nil
}

// checkBotGrant refuses an action a bot credential of this kind may not
// carry: only actions on a space, never the owner's (GrantableTo).
func checkBotGrant(kind authctx.CredentialKind, action authctx.Action) error {
	if action.GrantableTo(kind) {
		return nil
	}
	what := "a hook"
	if kind == authctx.CredentialBotToken {
		what = "a bot token"
	}
	return connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("%s can't be allowed to %s", what, action.Describe()))
}

// VerifyHookToken resolves the token in a hook URL. Any other kind of
// credential is refused, as a hook token is everywhere else.
func (s *Service) VerifyHookToken(ctx context.Context, token string) (authctx.Identity, error) {
	id, err := s.verify(ctx, token, true)
	if err != nil {
		return authctx.Identity{}, err
	}
	if id.Credential.Kind != authctx.CredentialIncomingHook {
		return authctx.Identity{}, errors.New("not a hook token")
	}
	return id, nil
}

func idList(id string) []string {
	if id == "" {
		return nil
	}
	return []string{id}
}

// toBot is a bot row with running_accounts' answer for it.
func toBot(user dbgen.User, runs bool) Bot {
	return Bot{
		ID: user.ID, Username: user.Username, DisplayName: user.DisplayName, AvatarFileID: deref(user.AvatarFileID), Bio: user.Bio,
		CreatedAt: user.CreatedAt, DeactivatedAt: user.DeactivatedAt,
		CreatedBy: deref(user.CreatedBy), Stopped: isStopped(user.DeactivatedAt, runs),
	}
}
