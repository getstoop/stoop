package app_test

import (
	"context"
	"path/filepath"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/app"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/realtime"
	"github.com/getstoop/stoop/internal/rowid"
)

// Who the voice check lets stay in a room: whoever could join it now, and
// whose account is active, since a deactivated one keeps its memberships.
// A room that is not one of ours is not ours to judge; one of ours that
// nobody can join keeps nobody.
func TestE2EVoiceCheckAccess(t *testing.T) {
	databaseURL := dbtest.NewURL(t)
	site := newHarnessOn(t, databaseURL,
		// Never called: the check's passes are far apart for a test.
		"STOOP_LIVEKIT_URL", "http://127.0.0.1:1",
		"STOOP_LIVEKIT_KEY_FILE", filepath.Join(t.TempDir(), "keys.yaml"))
	casey := site.person("casey")
	stoop, general := site.space(casey, "The Stoop")
	ada, bea, cyd := site.person("ada"), site.person("bea"), site.person("cyd")
	code := site.invite(casey, stoop)
	site.join(ada, code)
	site.join(bea, code)
	caseyID, adaID, beaID, cydID := site.userID(casey), site.userID(ada), site.userID(bea), site.userID(cyd)
	everyone := []string{caseyID, adaID, beaID, cydID, "not-an-account"}

	channel := func(name string, private bool) string {
		return site.rpc(casey, "stoop.chat.v1.ChatService/CreateChannel", map[string]any{
			"spaceId": stoop, "name": name, "kind": "CHANNEL_KIND_VOICE", "private": private,
		}).expect(t, "ok").str("channel.id")
	}
	porch, den := channel("porch", false), channel("den", true)
	site.rpc(casey, "stoop.chat.v1.ChatService/AddChannelMembers", map[string]any{
		"channelId": den, "userIds": []string{adaID},
	}).expect(t, "ok")

	pool, err := pgxpool.New(context.Background(), databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	access := app.VoiceAccessOn(pool)
	check := func(when, room string, want realtime.RoomAccess) {
		t.Helper()
		got, err := access.VoiceRoomAccess(context.Background(), room, everyone)
		if err != nil {
			t.Fatalf("%s: %v", when, err)
		}
		slices.Sort(got.Allowed)
		slices.Sort(want.Allowed)
		if got.Ours != want.Ours || got.SpaceID != want.SpaceID || got.Private != want.Private || !slices.Equal(got.Allowed, want.Allowed) {
			t.Errorf("%s: %+v, want %+v", when, got, want)
		}
	}

	check("public voice", porch, realtime.RoomAccess{Ours: true, SpaceID: stoop, Allowed: []string{caseyID, adaID, beaID}})
	check("private voice", den, realtime.RoomAccess{Ours: true, SpaceID: stoop, Private: true, Allowed: []string{caseyID, adaID}})
	check("a text channel", general, realtime.RoomAccess{Ours: true, SpaceID: stoop})
	check("no such channel", rowid.New(), realtime.RoomAccess{})
	check("a name that is no id", "lobby", realtime.RoomAccess{})

	site.rpc(casey, "stoop.instance.v1.InstanceService/SetUserActive", map[string]any{"userId": beaID, "active": false}).expect(t, "ok")
	check("bea deactivated", porch, realtime.RoomAccess{Ours: true, SpaceID: stoop, Allowed: []string{caseyID, adaID}})

	site.rpc(casey, "stoop.chat.v1.ChatService/UpdateSpace", map[string]any{"spaceId": stoop, "voiceEnabled": false}).expect(t, "ok")
	check("voice off in the space", porch, realtime.RoomAccess{Ours: true, SpaceID: stoop})
}
