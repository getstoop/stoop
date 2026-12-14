package auth_test

import (
	"context"
	"crypto/sha256"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/alexedwards/argon2id"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
)

func TestBotsAndHookTokens(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	casey, _ := signIn(t, svc, "casey", "correct horse battery")
	bg := context.Background()

	bot, err := svc.CreateBot(bg, "Uptime", "Uptime Kuma", authctx.UserID(casey))
	if err != nil {
		t.Fatal(err)
	}
	if bot.Username != "uptime" || bot.DeactivatedAt != nil || bot.CreatedBy != authctx.UserID(casey) || bot.Stopped {
		t.Errorf("bot = %+v", bot)
	}
	if _, err := svc.CreateBot(bg, "uptime", "again", authctx.UserID(casey)); codeOf(err) != connect.CodeAlreadyExists {
		t.Errorf("duplicate username: %v", err)
	}
	if _, err := svc.CreateBot(bg, "everyone", "x", authctx.UserID(casey)); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("reserved username: %v", err)
	}
	if _, err := svc.GetBot(bg, authctx.UserID(casey)); codeOf(err) != connect.CodeNotFound {
		t.Errorf("a person answered as a bot: %v", err)
	}
	if _, err := svc.GetBot(bg, uuid.NewString()); codeOf(err) != connect.CodeNotFound {
		t.Errorf("an unknown id answered as a bot: %v", err)
	}
	// A read that fails is not "no such bot": callers retry on it.
	cancelled, cancel := context.WithCancel(bg)
	cancel()
	if _, err := svc.GetBot(cancelled, bot.ID); err == nil || codeOf(err) == connect.CodeNotFound {
		t.Errorf("a failed read of a bot: %v, want an error that is not NotFound", err)
	}

	// A bot never signs in, even if its row somehow holds a password:
	// the answer is the one an unknown handle gets.
	if _, err := svc.Login(bg, connect.NewRequest(&authv1.LoginRequest{Username: "uptime", Password: ""})); err == nil {
		t.Error("a bot logged in")
	}
	hash, err := argon2id.CreateHash("hunter22", testArgon2)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(bg, `UPDATE users SET password_hash = $1 WHERE id = $2`, hash, bot.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Login(bg, connect.NewRequest(&authv1.LoginRequest{Username: "uptime", Password: "hunter22"})); codeOf(err) != connect.CodeUnauthenticated {
		t.Errorf("a bot with a password: want unauthenticated, got %v", err)
	}

	// A bot never holds the instance role: both promote paths refuse it,
	// and the schema refuses a row that slips past them.
	if _, err := svc.SetAccountRole(bg, bot.ID, authctx.RoleAdmin); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("promote a bot by id: %v", err)
	}
	if _, err := svc.SetRoleByUsername(bg, "uptime", authctx.RoleAdmin); err == nil {
		t.Error("promote a bot by username succeeded")
	}
	if _, err := pool.Exec(bg, `UPDATE users SET role = 'admin' WHERE id = $1`, bot.ID); err == nil {
		t.Error("the schema let a bot be admin")
	}
	if _, err := svc.SetAccountRole(bg, bot.ID, authctx.RoleMember); err != nil {
		t.Errorf("setting a bot to member should be a no-op, got %v", err)
	}

	// What only makes sense for a person is refused for a bot, in words.
	if _, _, err := svc.ResetPassword(bg, bot.ID); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("reset a bot's password: %v", err)
	}
	if _, err := svc.SetAccountUsernameFrozen(bg, bot.ID, true); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("freeze a bot's username: %v", err)
	}
	asBot := authctx.WithIdentity(bg, authctx.Identity{UserID: bot.ID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{Kind: authctx.CredentialBotToken, Grants: []authctx.Action{authctx.ProfileManage}}})
	if _, err := svc.UpdateProfile(asBot, connect.NewRequest(&authv1.UpdateProfileRequest{DisplayName: "Sneaky"})); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("a bot edited its own profile: %v", err)
	}

	// An admin writes the bio; it takes a person's shape and shows on the
	// card. Files asks who is a bot before setting an avatar for them.
	long := strings.Repeat("x", 301)
	if _, err := svc.UpdateBot(bg, bot.ID, nil, nil, &long); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a 301-character bio: %v", err)
	}
	about := "Posts when a service\n\ngoes down."
	updated, err := svc.UpdateBot(bg, bot.ID, nil, nil, &about)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Bio != "Posts when a service goes down." {
		t.Errorf("bio = %q", updated.Bio)
	}
	if isBot, err := svc.IsBot(bg, bot.ID); err != nil || !isBot {
		t.Errorf("IsBot(bot) = %v, %v", isBot, err)
	}
	if isBot, err := svc.IsBot(bg, authctx.UserID(casey)); err != nil || isBot {
		t.Errorf("IsBot(person) = %v, %v", isBot, err)
	}

	// The card and GetMe say what it is.
	profile, err := svc.GetUserProfile(casey, connect.NewRequest(&authv1.GetUserProfileRequest{UserId: bot.ID}))
	if err != nil {
		t.Fatal(err)
	}
	if profile.Msg.Profile.Kind != accessv1.IdentityKind_IDENTITY_KIND_BOT || profile.Msg.Profile.Bio != updated.Bio {
		t.Errorf("bot profile = %+v", profile.Msg.Profile)
	}
	if me, err := svc.GetMe(asBot, connect.NewRequest(&authv1.GetMeRequest{})); err != nil {
		t.Fatal(err)
	} else if me.Msg.User.Kind != accessv1.IdentityKind_IDENTITY_KIND_BOT {
		t.Errorf("bot GetMe kind = %v", me.Msg.User.Kind)
	}
	if me, err := svc.GetMe(casey, connect.NewRequest(&authv1.GetMeRequest{})); err != nil {
		t.Fatal(err)
	} else if me.Msg.User.Kind != accessv1.IdentityKind_IDENTITY_KIND_PERSON {
		t.Errorf("person GetMe kind = %v", me.Msg.User.Kind)
	}

	spaceID, channelID := uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(bg, `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Porch', $2)`, spaceID, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(bg, `INSERT INTO channels (id, space_id, name, position) VALUES ($1, $2, 'general', 0)`, channelID, spaceID); err != nil {
		t.Fatal(err)
	}
	var joined time.Time
	if err := pool.QueryRow(bg, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') RETURNING joined_at`,
		spaceID, bot.ID).Scan(&joined); err != nil {
		t.Fatal(err)
	}

	// A hook token: bounded to one channel, refused everywhere but the hook URL.
	hook, secret, err := svc.MintCredential(bg, auth.MintBotCredential{
		HolderID: bot.ID, Kind: authctx.CredentialIncomingHook, Name: "alerts",
		Grants: []authctx.Action{authctx.MessagesPost}, ChannelID: channelID, CreatedBy: authctx.UserID(casey),
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(secret, "stp_hook_") || hook.Hint != secret[len(secret)-4:] || !hook.Bounded {
		t.Errorf("hook = %+v secret %q", hook, secret)
	}
	if _, err := svc.VerifyToken(bg, secret); err == nil {
		t.Error("a hook token worked as a bearer token")
	}
	id, err := svc.VerifyHookToken(bg, secret)
	if err != nil {
		t.Fatal(err)
	}
	if id.UserID != bot.ID || id.Kind != authctx.KindBot || id.Credential.Kind != authctx.CredentialIncomingHook ||
		!id.Credential.Reaches("", channelID) || id.Credential.Reaches(spaceID, "") || !id.Credential.Covers(authctx.MessagesPost) || id.Credential.Covers(authctx.MessagesRead) {
		t.Errorf("hook identity = %+v", id)
	}

	// Minting rules.
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialIncomingHook, Name: "x", Grants: []authctx.Action{authctx.MessagesPost}}); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("hook without a channel: %v", err)
	}
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialIncomingHook, Name: "x", Grants: []authctx.Action{authctx.InstanceRead}, ChannelID: channelID}); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("bounded hook with an instance action: %v", err)
	}
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: authctx.UserID(casey), Kind: authctx.CredentialBotToken, Name: "x", Grants: []authctx.Action{authctx.MessagesRead}, SpaceID: spaceID, MemberSince: joined}); codeOf(err) != connect.CodeNotFound {
		t.Errorf("a person got a bot credential: %v", err)
	}
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "x", Grants: []authctx.Action{authctx.MessagesRead}}); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a bot token without a space: %v", err)
	}
	token, tokenSecret, err := svc.MintCredential(bg, auth.MintBotCredential{
		HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "reader",
		Grants: []authctx.Action{authctx.SpaceRead, authctx.MessagesRead}, SpaceID: spaceID, MemberSince: joined,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(tokenSecret, "stp_bot_") {
		t.Errorf("bot token secret %q", tokenSecret)
	}
	if tid, err := svc.VerifyToken(bg, tokenSecret); err != nil || tid.Credential.Kind != authctx.CredentialBotToken || !tid.Credential.Bounded ||
		!tid.Credential.Reaches(spaceID, "") || tid.Credential.Reaches(uuid.NewString(), "") || tid.Credential.Reaches("", "") {
		t.Errorf("bot token verified as %+v, %v", tid, err)
	}
	// A bot token carries actions on a space and nothing else: not the
	// account's, not the server's, not the owner's, not invites.
	for _, action := range []authctx.Action{authctx.ActivityRead, authctx.InstanceRead, authctx.SpaceDelete, authctx.InvitesCreate, authctx.InvitesManage} {
		_, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "x",
			Grants: []authctx.Action{authctx.MessagesRead, action}, SpaceID: spaceID, MemberSince: joined})
		if codeOf(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), action.Describe()) {
			t.Errorf("a bot token with %s: %v", action, err)
		}
	}
	if _, err := svc.VerifyHookToken(bg, tokenSecret); err == nil {
		t.Error("a bot token worked as a hook token")
	}

	// A hook is held to the same rule, at minting and when its grant
	// changes.
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialIncomingHook, Name: "x",
		Grants: []authctx.Action{authctx.MessagesPost, authctx.InvitesCreate}, ChannelID: channelID}); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a hook with invites.create: %v", err)
	}
	if err := svc.ChangeCredentialGrants(bg, hook.ID, []authctx.Action{authctx.SpaceDelete}, nil); codeOf(err) != connect.CodeInvalidArgument {
		t.Errorf("a hook's grant changed to space.delete: %v", err)
	}

	// Grants change in place, the rest kept; listing never carries the
	// secret.
	if err := svc.ChangeCredentialGrants(bg, hook.ID, []authctx.Action{authctx.MessagesNotifyEntireChannel}, nil); err != nil {
		t.Fatal(err)
	}
	if err := svc.ChangeCredentialGrants(bg, hook.ID, []authctx.Action{authctx.MessagesPostAnnouncements}, []authctx.Action{authctx.MessagesNotifyEntireChannel}); err != nil {
		t.Fatal(err)
	}
	if err := svc.ChangeCredentialGrants(bg, hook.ID, []authctx.Action{authctx.MessagesNotifyEntireChannel}, nil); err != nil {
		t.Fatal(err)
	}
	if changed, err := svc.BotCredentials(bg, nil, []string{hook.ID}); err != nil || len(changed) != 1 ||
		!slices.Equal(changed[0].Grants, []authctx.Action{authctx.MessagesPost, authctx.MessagesPostAnnouncements, authctx.MessagesNotifyEntireChannel}) {
		t.Errorf("the hook's grant after three changes = %+v, %v", changed, err)
	}
	creds, err := svc.BotCredentials(bg, []string{bot.ID}, nil)
	if err != nil || len(creds) != 2 {
		t.Fatalf("credentials = %+v, %v", creds, err)
	}
	if all, err := svc.BotCredentials(bg, nil, nil); err != nil || len(all) != 2 {
		t.Errorf("every bot credential = %+v, %v", all, err)
	}
	byID, err := svc.BotCredentials(bg, nil, []string{hook.ID})
	if err != nil || len(byID) != 1 || len(byID[0].Grants) != 3 || byID[0].ChannelIDs[0] != channelID {
		t.Errorf("by id = %+v, %v", byID, err)
	}
	if byID, _ := svc.BotCredentials(bg, nil, []string{token.ID}); len(byID) != 1 || len(byID[0].SpaceIDs) != 1 || byID[0].SpaceIDs[0] != spaceID {
		t.Errorf("token by id = %+v", byID)
	}

	// Leaving a space takes the tokens for it; a person holds none.
	second, _, err := svc.MintCredential(bg, auth.MintBotCredential{
		HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "second", Grants: []authctx.Action{authctx.MessagesRead}, SpaceID: spaceID, MemberSince: joined,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteDeadTokens(bg, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteDeadTokens(bg, bot.ID); err != nil {
		t.Fatal(err)
	}
	if live, _ := svc.BotCredentials(bg, []string{bot.ID}, nil); len(live) != 3 {
		t.Errorf("the clean-up took live tokens: %+v", live)
	}
	if _, err := pool.Exec(bg, `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, bot.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteDeadTokens(bg, bot.ID); err != nil {
		t.Fatal(err)
	}
	if left, _ := svc.BotCredentials(bg, []string{bot.ID}, nil); len(left) != 1 || left[0].ID != hook.ID {
		t.Errorf("after leaving the space = %+v (second token %s)", left, second.ID)
	}

	// Revoking and deactivating.
	if err := svc.RevokeCredential(bg, hook.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyHookToken(bg, secret); err == nil {
		t.Error("a revoked hook token still verifies")
	}
	if err := svc.RevokeCredential(bg, hook.ID); codeOf(err) != connect.CodeNotFound {
		t.Errorf("revoking twice: %v", err)
	}
	if err := svc.DeactivateBot(bg, bot.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := svc.GetBot(bg, bot.ID); got.DeactivatedAt == nil {
		t.Error("bot not deactivated")
	}
	if _, _, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "x", Grants: []authctx.Action{authctx.MessagesRead}, SpaceID: spaceID, MemberSince: joined}); codeOf(err) != connect.CodeNotFound {
		t.Errorf("a deactivated bot got a credential: %v", err)
	}
	if err := svc.DeactivateBot(bg, authctx.UserID(casey)); codeOf(err) != connect.CodeNotFound {
		t.Errorf("deactivating a person as a bot: %v", err)
	}
}

// A bot token is bound to the membership it was minted under: the bound
// goes when that membership does, and a mint checked against a
// membership that has since ended fails, even after the bot is back.
func TestBotTokenIsBoundToItsMembership(t *testing.T) {
	pool := dbtest.New(t)
	svc := auth.New(pool, auth.Options{Argon2Params: testArgon2})
	casey, _ := signIn(t, svc, "casey", "correct horse battery")
	bg := context.Background()
	bot, err := svc.CreateBot(bg, "uptime", "Uptime", authctx.UserID(casey))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := uuid.NewString()
	if _, err := pool.Exec(bg, `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Porch', $2)`, spaceID, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	join := func() time.Time {
		t.Helper()
		var joined time.Time
		if err := pool.QueryRow(bg, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'bot', 'bot') RETURNING joined_at`,
			spaceID, bot.ID).Scan(&joined); err != nil {
			t.Fatal(err)
		}
		return joined
	}
	leave := func() {
		t.Helper()
		if _, err := pool.Exec(bg, `DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, bot.ID); err != nil {
			t.Fatal(err)
		}
	}
	mint := func(since time.Time) (string, error) {
		_, secret, err := svc.MintCredential(bg, auth.MintBotCredential{HolderID: bot.ID, Kind: authctx.CredentialBotToken, Name: "reader",
			Grants: []authctx.Action{authctx.MessagesRead}, SpaceID: spaceID, MemberSince: since})
		return secret, err
	}

	first := join()
	secret, err := mint(first)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(bg, secret); err != nil {
		t.Fatalf("a fresh token: %v", err)
	}
	// Leaving takes the bound with it, in the same statement.
	leave()
	if _, err := svc.VerifyToken(bg, secret); err == nil {
		t.Error("a token outlived its bot's membership")
	}
	// A mint checked before the bot left, landing after it is back.
	join()
	if _, err := mint(first); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("a mint under the ended membership: %v", err)
	}
	// Nothing at all, if the bot is not back.
	leave()
	if _, err := mint(first); codeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("a mint with the bot gone: %v", err)
	}
	if creds, _ := svc.BotCredentials(bg, []string{bot.ID}, nil); len(creds) != 1 || len(creds[0].SpaceIDs) != 0 {
		t.Errorf("credentials = %+v, want only the first token, with no bound", creds)
	}

	// The clean-up for that old removal runs late, after the bot is back
	// and has a new token: it deletes the dead token and never the new.
	fresh, err := mint(join())
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteDeadTokens(bg, bot.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(bg, fresh); err != nil {
		t.Errorf("the late clean-up took the new token: %v", err)
	}
	if creds, _ := svc.BotCredentials(bg, []string{bot.ID}, nil); len(creds) != 1 || len(creds[0].SpaceIDs) != 1 {
		t.Errorf("after the clean-up = %+v, want the new token alone", creds)
	}

	// The tie can't be left out: a space bound without its membership is
	// refused by the database, and one naming someone else's membership
	// counts for nothing when the token is verified.
	// A credential of its own with no bound yet, so the one thing that can
	// refuse the row below is the tie: MATCH FULL on the membership key.
	var bare string
	if err := pool.QueryRow(bg, `INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants, bounded)
		VALUES (gen_random_uuid(), $1, 'bot_token', $2, 'bare', '{messages.read}', true) RETURNING id`,
		bot.ID, []byte("bare-token-hash")).Scan(&bare); err != nil {
		t.Fatal(err)
	}
	_, err = pool.Exec(bg, `INSERT INTO credential_bounds (credential_id, space_id) VALUES ($1, $2)`, bare, spaceID)
	var refusal *pgconn.PgError
	if !errors.As(err, &refusal) || refusal.Code != "23503" || refusal.ConstraintName != "credential_bounds_membership_fkey" {
		t.Errorf("a space bound with no membership: %v, want the membership key's refusal", err)
	}
	if _, err := pool.Exec(bg, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, 'owner', 'person')`,
		spaceID, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	borrowed := "stp_bot_borrowed"
	sum := sha256.Sum256([]byte(borrowed))
	if _, err := pool.Exec(bg, `WITH made AS (
			INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants, bounded)
			VALUES (gen_random_uuid(), $1, 'bot_token', $2, 'borrowed', '{messages.read}', true) RETURNING id)
		INSERT INTO credential_bounds (credential_id, space_id, member_id, member_since)
		SELECT made.id, m.space_id, m.user_id, m.joined_at FROM made, space_members m
		WHERE m.space_id = $3 AND m.user_id = $4`, bot.ID, sum[:], spaceID, authctx.UserID(casey)); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.VerifyToken(bg, borrowed); err == nil {
		t.Error("a bot token bound to another account's membership was accepted")
	}
}

// ownerID is the server's owner: the first account a test signed in,
// and so an admin who can be a bot's creator.
func ownerID(t *testing.T, pool *pgxpool.Pool) string {
	t.Helper()
	var id string
	if err := pool.QueryRow(context.Background(), `SELECT id::text FROM users WHERE is_owner`).Scan(&id); err != nil {
		t.Fatalf("find the owner: %v", err)
	}
	return id
}
