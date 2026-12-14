package app_test

import (
	"context"
	"crypto/sha256"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/db/dbtest"
)

// The second line of defence behind minting: what the handlers and the
// verifier refuse when a bot's credential is somehow out of step with
// where the bot is. Each case writes the database directly to get there.

// botSite is a server with voice configured, a pool onto its database,
// casey (the admin) with two spaces, and a bot in both.
type botSite struct {
	*harness
	pool                       *pgxpool.Pool
	casey, bot                 string
	stoop, general, stoopVoice string
	yard, yardGeneral          string
}

// newHarnessWithPool is a fresh server and a pool onto its database, for
// what a test must write behind the server's back.
func newHarnessWithPool(t *testing.T, env ...string) (*harness, *pgxpool.Pool) {
	t.Helper()
	databaseURL := dbtest.NewURL(t)
	site := newHarnessOn(t, databaseURL, env...)
	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return site, pool
}

// insertCredential stores a credential for the holder with a secret of
// our own, as auth would hash it, and returns the secret: a credential
// no path would mint, to reach what stands behind minting.
func insertCredential(t *testing.T, pool *pgxpool.Pool, holderID, kind string, bounded bool, grants string) string {
	t.Helper()
	secret := "stp_test_" + uuid.NewString()
	sum := sha256.Sum256([]byte(secret))
	if _, err := pool.Exec(context.Background(), `INSERT INTO credentials (id, holder_id, kind, token_hash, name, grants, bounded)
		VALUES (gen_random_uuid(), $1, $2, $3, 'inserted', $4, $5)`, holderID, kind, sum[:], grants, bounded); err != nil {
		t.Fatal(err)
	}
	return secret
}

func newBotSite(t *testing.T) botSite {
	t.Helper()
	site, pool := newHarnessWithPool(t,
		"STOOP_LIVEKIT_URL", "http://127.0.0.1:7880",
		"STOOP_LIVEKIT_KEY_FILE", filepath.Join(t.TempDir(), "keys.yaml"))
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	yard, yardGeneral := site.space(casey, "Yard")
	stoopVoice := site.rpc(casey, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
		"spaceId": stoop, "name": "hangout", "kind": "CHANNEL_KIND_VOICE",
	}).expect(t, "ok").str("channel.id")
	bot := site.bot(casey, "uptime")
	site.addBot(casey, bot, stoop)
	site.addBot(casey, bot, yard)
	return botSite{harness: site, pool: pool, casey: casey, bot: bot,
		stoop: stoop, general: general, stoopVoice: stoopVoice, yard: yard, yardGeneral: yardGeneral}
}

// exec runs one statement against the site's database.
func (site botSite) exec(sql string, args ...any) {
	site.t.Helper()
	if _, err := site.pool.Exec(context.Background(), sql, args...); err != nil {
		site.t.Fatal(err)
	}
}

// dropMembership takes the bot out of a space behind every code path's
// back, as a removal whose revocation failed would leave it.
func (site botSite) dropMembership(spaceID string) {
	site.t.Helper()
	site.exec(`DELETE FROM space_members WHERE space_id = $1 AND user_id = $2`, spaceID, site.bot)
}

// insertCredential stores a credential for the site's bot.
func (site botSite) insertCredential(kind string, bounded bool, grants string) string {
	site.t.Helper()
	return insertCredential(site.t, site.pool, site.bot, kind, bounded, grants)
}

// unlinkedToken stores a bot token for the site's bot bound to a space
// but not to the bot's membership there, which no path mints: deleting
// the membership leaves it valid, so what the handlers ask of a bot
// that is not in the space can still be reached.
func (site botSite) unlinkedToken(spaceID, grants string) string {
	site.t.Helper()
	secret := site.insertCredential("bot_token", true, grants)
	sum := sha256.Sum256([]byte(secret))
	site.exec(`INSERT INTO credential_bounds (credential_id, space_id)
		SELECT id, $2 FROM credentials WHERE token_hash = $1`, sum[:], spaceID)
	return secret
}

func (site botSite) startUpload(token, channelID string) reply {
	site.t.Helper()
	return site.uploads(token, http.MethodPost, "/files/uploads",
		fmt.Appendf(nil, `{"channelId":%q,"name":"big.txt","size":10}`, channelID))
}

// The part, status and cancel routes of an upload ask what its start
// asked: another space's token, a token that may not post, and a bot no
// longer in the space are each refused on all three.
func TestE2EBotUploadRoutesCheckTheSpace(t *testing.T) {
	site := newBotSite(t)
	yardToken := site.botToken(site.casey, site.bot, site.yard, "messages.read", "messages.post")
	readOnly := site.botToken(site.casey, site.bot, site.yard, "messages.read")
	stoopToken := site.botToken(site.casey, site.bot, site.stoop, "messages.read", "messages.post")
	part := "/files/uploads/" + site.startUpload(yardToken, site.yardGeneral).expectStatus(t, http.StatusCreated).str("id")
	site.uploads(yardToken, http.MethodGet, part, nil).expectStatus(t, http.StatusOK)

	refusedEverywhere := func(token, who string) {
		t.Helper()
		for _, route := range []struct {
			method, path string
			body         []byte
		}{
			{http.MethodPut, part + "?offset=0", []byte("01234")},
			{http.MethodGet, part, nil},
			{http.MethodDelete, part, nil},
		} {
			if got := site.uploads(token, route.method, route.path, route.body); got.status != http.StatusForbidden {
				t.Errorf("%s: %s %s answered %d: %s", who, route.method, route.path, got.status, got.raw)
			}
		}
	}
	refusedEverywhere(stoopToken, "another space's token")
	refusedEverywhere(readOnly, "a token that may not post")

	// A bot no longer in the space: a minted token went with its
	// membership, so the handler's own check is reached with a token
	// bound to the space alone.
	unlinked := site.unlinkedToken(site.yard, "{messages.read,messages.post}")
	part = "/files/uploads/" + site.startUpload(unlinked, site.yardGeneral).expectStatus(t, http.StatusCreated).str("id")
	site.dropMembership(site.yard)
	site.uploads(yardToken, http.MethodGet, part, nil).expectStatus(t, http.StatusUnauthorized)
	refusedEverywhere(unlinked, "a bot no longer in the space")
}

// A bot added back to a space starts with no tokens for it: one left
// behind by a removal that did not revoke it is revoked on the way in.
func TestE2EBotReaddedLeavesOldTokensRevoked(t *testing.T) {
	site := newBotSite(t)
	stale := site.mintBotToken(site.casey, site.bot, site.yard, "messages.read").expect(t, "ok")
	site.dropMembership(site.yard)
	site.addBot(site.casey, site.bot, site.yard)
	site.list(stale.str("secret"), site.yardGeneral).expect(t, "unauthenticated")
	for _, listed := range site.rpc(site.casey, "stoop.integrations.v1.IntegrationService/ListBots", map[string]any{}).expect(t, "ok").list("bots") {
		tokens, _ := listed.(map[string]any)["tokens"].([]any)
		for _, token := range tokens {
			if token.(map[string]any)["id"] == stale.str("token.id") {
				t.Error("the stale token is still listed")
			}
		}
	}
	// Adding a bot already in the space keeps its tokens.
	live := site.botToken(site.casey, site.bot, site.stoop, "messages.read")
	site.addBot(site.casey, site.bot, site.stoop)
	site.list(live, site.general).expect(t, "ok")
}

// A bot token that is not bound to exactly one space authenticates
// nothing, whatever it carries: the verifier refuses it before the sweep
// gets to it.
func TestE2EBotTokenWithoutOneSpaceIsRefused(t *testing.T) {
	site := newBotSite(t)
	unbounded := site.insertCredential("bot_token", false, "{space.read,messages.read}")
	bare := site.insertCredential("bot_token", true, "{space.read,messages.read}")
	for name, token := range map[string]string{"unbounded": unbounded, "bounded with no space": bare} {
		if got := site.list(token, site.general); got.code() != "unauthenticated" {
			t.Errorf("%s: ListMessages = %s", name, got.raw)
		}
		if got := site.rpc(token, "stoop.chat.v1.ChatService/ListSpaces", map[string]any{}); got.code() != "unauthenticated" {
			t.Errorf("%s: ListSpaces = %s", name, got.raw)
		}
		if got := site.rpc(token, "stoop.auth.v1.AuthService/GetMe", map[string]any{}); got.code() != "unauthenticated" {
			t.Errorf("%s: GetMe = %s", name, got.raw)
		}
	}
}

// A token whose bot is not a member of its space reaches nothing there.
// A minted one is bound to the membership and goes with it; one bound to
// the space alone, which no path mints, is refused by the handlers, which
// ask about membership whatever the token says.
func TestE2EBotTokenOfANonMemberIsRefused(t *testing.T) {
	site := newBotSite(t)
	minted := site.botToken(site.casey, site.bot, site.stoop, "space.read", "messages.read", "messages.post", "voice.join")
	token := site.unlinkedToken(site.stoop, "{space.read,messages.read,messages.post,voice.join}")
	file := site.upload(site.casey, site.general, "note.txt", "hello").expectStatus(t, http.StatusCreated).str("id")
	site.list(token, site.general).expect(t, "ok")
	site.dropMembership(site.stoop)
	// A minted token is bound to the membership and went with it.
	site.list(minted, site.general).expect(t, "unauthenticated")
	// The profile of someone still in the space reads as unknown.
	ada := site.person("ada")
	site.join(ada, site.invite(site.casey, site.stoop))
	site.rpc(token, "stoop.auth.v1.AuthService/GetUserProfile", map[string]any{"userId": site.userID(ada)}).expect(t, "not_found")

	site.list(token, site.general).expect(t, "permission_denied")
	site.send(token, site.general, "still here?").expect(t, "permission_denied")
	site.rpc(token, "stoop.chat.v1.ChatService/SearchMessages", map[string]any{"spaceId": site.stoop, "query": "hello"}).expect(t, "permission_denied")
	site.rpc(token, "stoop.chat.v1.ChatService/ListMembers", map[string]any{"spaceId": site.stoop}).expect(t, "permission_denied")
	if got := site.upload(token, site.general, "up.txt", "up"); got.status != http.StatusForbidden {
		t.Errorf("upload answered %d: %s", got.status, got.raw)
	}
	if got := site.get(token, "/files/"+file); got.status == http.StatusOK {
		t.Errorf("download answered %d", got.status)
	}
	site.rpc(token, "stoop.voice.v1.VoiceService/JoinVoiceChannel", map[string]any{"channelId": site.stoopVoice}).expect(t, "permission_denied")
}

// The handlers' own refusals of a bot, reached without minting: a bot
// token can no longer carry the account's and the server's actions, so a
// credential that does is inserted directly (a personal token held by
// the bot, which no path makes), and the handlers still say no.
func TestE2EHandlersRefuseABot(t *testing.T) {
	site := newBotSite(t)
	wide := site.insertCredential("personal_token", false,
		"{space.read,messages.read,messages.post,profile.manage,preferences.manage,instance.read,spaces.create,dms.post}")
	site.rpc(wide, "stoop.auth.v1.AuthService/UpdateProfile", map[string]any{"displayName": "Sneaky"}).expect(t, "failed_precondition", "server admin")
	site.rpc(wide, "stoop.auth.v1.AuthService/AcceptTerms", map[string]any{"version": 1}).expect(t, "failed_precondition")
	site.rpc(wide, "stoop.instance.v1.InstanceService/ListUsers", map[string]any{}).expect(t, "permission_denied")
	site.rpc(wide, "stoop.chat.v1.ChatService/CreateSpace", map[string]any{"name": "Bot's own"}).expect(t, "permission_denied", "can't create a space")
	site.rpc(wide, "stoop.chat.v1.ChatService/OpenDirectMessage", map[string]any{"userIds": []string{site.userID(site.casey)}}).expect(t, "permission_denied", "direct messages")
	site.reportUser(wide, site.userID(site.casey)).expect(t, "permission_denied")
	// Where a bot is, is a server admin's to decide.
	site.rpc(wide, "stoop.chat.v1.ChatService/JoinSpace", map[string]any{"code": site.invite(site.casey, site.stoop)}).expect(t, "permission_denied", "Server admin")
	site.rpc(wide, "stoop.chat.v1.ChatService/LeaveSpace", map[string]any{"spaceId": site.stoop}).expect(t, "permission_denied", "Server admin")
}

// Minting races removing the bot and adding it back: whichever way each
// round falls, no token outlives the membership it was minted under. A
// token that works after a round is bound to the membership the bot holds
// now; any other is refused.
func TestE2EBotTokenMintRacingARemoval(t *testing.T) {
	site := newBotSite(t)
	var stale []string
	for round := 0; round < 25; round++ {
		var minted reply
		var wait sync.WaitGroup
		wait.Add(2)
		go func() {
			defer wait.Done()
			minted = site.rpc(site.casey, "stoop.integrations.v1.IntegrationService/CreateBotToken", map[string]any{
				"botUserId": site.bot, "name": "racer", "spaceId": site.yard, "permissions": perms([]string{"messages.read"}),
			})
		}()
		go func() {
			defer wait.Done()
			site.rpc(site.casey, "stoop.integrations.v1.IntegrationService/RemoveBotFromSpace", map[string]any{"botUserId": site.bot, "spaceId": site.yard})
			site.rpc(site.casey, "stoop.integrations.v1.IntegrationService/AddBotToSpace", map[string]any{"botUserId": site.bot, "spaceId": site.yard})
		}()
		wait.Wait()
		if minted.code() != "ok" {
			continue
		}
		var current bool
		if err := site.pool.QueryRow(context.Background(), `SELECT EXISTS (
			SELECT 1 FROM credential_bounds b JOIN space_members m
			  ON m.space_id = b.space_id AND m.user_id = b.member_id AND m.joined_at = b.member_since
			WHERE b.credential_id = $1)`, minted.str("token.id")).Scan(&current); err != nil {
			t.Fatal(err)
		}
		works := site.list(minted.str("secret"), site.yardGeneral).code() == "ok"
		if works && !current {
			t.Errorf("round %d: a token works without being bound to the bot's membership", round)
		}
		if !current {
			stale = append(stale, minted.str("secret"))
		}
	}
	// One more removal ends every token minted so far.
	site.removeBot(site.casey, site.bot, site.yard)
	site.addBot(site.casey, site.bot, site.yard)
	for _, secret := range stale {
		site.list(secret, site.yardGeneral).expect(t, "unauthenticated")
	}
	if left := site.rpc(site.casey, "stoop.integrations.v1.IntegrationService/ListBots", map[string]any{}).expect(t, "ok"); strings.Contains(left.raw, "racer") {
		t.Errorf("tokens outlived the last removal: %s", left.raw)
	}
}
