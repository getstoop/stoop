package app_test

import (
	"encoding/base64"
	"image/png"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"
)

const (
	listEmoji   = "stoop.chat.v1.ChatService/ListCustomEmoji"
	addEmoji    = "stoop.chat.v1.ChatService/AddCustomEmoji"
	removeEmoji = "stoop.chat.v1.ChatService/RemoveCustomEmoji"
)

func emojiRequest(name string, image []byte) map[string]any {
	return map[string]any{"name": name, "image": base64.StdEncoding.EncodeToString(image)}
}

// Custom emoji over HTTP: the admin adds one, its image is served to
// anyone signed in, refusals name their field, and the gate turns away a
// bot token and a personal token without emoji.manage.
func TestE2ECustomEmoji(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey")
	ada := server.person("ada")
	stoop, _ := server.space(casey, "The Stoop")

	me := server.rpc(casey, "stoop.auth.v1.AuthService/GetMe", map[string]any{}).expect(t, "ok")
	if !slices.Contains(me.list("permissions"), any("PERMISSION_EMOJI_MANAGE")) {
		t.Errorf("the admin's permissions lack emoji.manage: %v", me.list("permissions"))
	}

	added := server.rpc(casey, addEmoji, emojiRequest("Bodega_Cat", encodedPNG(t, 300, 200))).expect(t, "ok")
	fileID := added.str("emoji.fileId")
	if added.str("emoji.name") != "bodega_cat" || fileID == "" {
		t.Fatalf("added: %s", added.raw)
	}

	// Ada shares nothing with casey and still sees it and its image.
	listed := server.rpc(ada, listEmoji, map[string]any{}).expect(t, "ok")
	if len(listed.list("emoji")) != 1 || listed.body["mayAdd"] == true {
		t.Errorf("ada's list: %s", listed.raw)
	}
	served := server.get(ada, "/files/"+fileID).expectStatus(t, http.StatusOK)
	if cfg, err := png.DecodeConfig(strings.NewReader(served.raw)); err != nil || cfg.Width != 128 || cfg.Height != 85 {
		t.Errorf("served %v %d×%d, want a 128×85 PNG", err, cfg.Width, cfg.Height)
	}
	if got := served.header.Get("Cache-Control"); got != "private, max-age=31536000, immutable" {
		t.Errorf("Cache-Control = %q", got)
	}
	server.get("", "/files/"+fileID).expectStatus(t, http.StatusUnauthorized)

	taken := server.rpc(casey, addEmoji, emojiRequest("bodega_cat", encodedPNG(t, 8, 8))).
		expect(t, "already_exists", "There’s already an emoji called :bodega_cat:.")
	if taken.field() != "name" {
		t.Errorf("taken names field %q", taken.field())
	}
	tooBig := server.rpc(casey, addEmoji, emojiRequest("too_big", make([]byte, 1<<20+1))).
		expect(t, "invalid_argument", "That image is over 1 MB.")
	if tooBig.field() != "image" {
		t.Errorf("too big names field %q", tooBig.field())
	}
	server.rpc(ada, addEmoji, emojiRequest("adas", encodedPNG(t, 8, 8))).
		expect(t, "permission_denied", "You can’t add emoji on this server.")

	// A bot lists them, and its token carries no emoji.manage.
	bot := server.bot(casey, "porchbot")
	server.addBot(casey, bot, stoop)
	botToken := server.botToken(casey, bot, stoop, "space.read", "space.manage")
	server.rpc(botToken, listEmoji, map[string]any{}).expect(t, "ok")
	server.rpc(botToken, addEmoji, emojiRequest("bot_made", encodedPNG(t, 8, 8))).
		expect(t, "permission_denied", "this token isn't allowed to add and remove custom emoji")
	emojiID := added.str("emoji.id")
	server.rpc(botToken, removeEmoji, map[string]any{"id": emojiID}).
		expect(t, "permission_denied", "this token isn't allowed to add and remove custom emoji")

	readOnly := server.pat(casey, "space.read")
	server.rpc(readOnly, addEmoji, emojiRequest("token_made", encodedPNG(t, 8, 8))).
		expect(t, "permission_denied", "this token isn't allowed to add and remove custom emoji")
	emojiToken := server.pat(casey, "emoji.manage")
	server.rpc(emojiToken, addEmoji, emojiRequest("token_made", encodedPNG(t, 8, 8))).expect(t, "ok")

	server.rpc(casey, removeEmoji, map[string]any{"id": emojiID}).expect(t, "ok")
	server.get(ada, "/files/"+fileID).expectStatus(t, http.StatusNotFound)
}

// The server's setting for who adds emoji: server admins by default,
// published beside the others.
func TestE2EEmojiCreationSetting(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey")
	const status = "stoop.instance.v1.InstanceService/GetInstanceStatus"
	if got := server.rpc("", status, map[string]any{}).expect(t, "ok").str("emojiCreation"); got != "EMOJI_CREATION_POLICY_ADMINS" {
		t.Errorf("default emojiCreation = %q", got)
	}
	server.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{
		"emojiCreation": "EMOJI_CREATION_POLICY_SPACE_ADMINS",
	}).expect(t, "ok")
	if got := server.rpc("", status, map[string]any{}).expect(t, "ok").str("emojiCreation"); got != "EMOJI_CREATION_POLICY_SPACE_ADMINS" {
		t.Errorf("emojiCreation after the update = %q", got)
	}
}

// A sweep with no grace period leaves a live emoji's files alone, and
// does not even try to delete them.
func TestE2ESweepKeepsCustomEmoji(t *testing.T) {
	server := newHarness(t, "STOOP_FILE_SWEEP_GRACE", "1ms")
	casey := server.person("casey")
	fileID := server.rpc(casey, addEmoji, emojiRequest("porch_light", encodedPNG(t, 64, 64))).expect(t, "ok").str("emoji.fileId")
	time.Sleep(10 * time.Millisecond)
	server.rpc(casey, "stoop.files.v1.FileService/SweepFiles", map[string]any{}).expect(t, "ok")
	row := server.awaitJobOutcome(casey, "sweep_files", "JOB_OUTCOME_SUCCEEDED", 10*time.Second)
	// A file the sweep wrongly took to be an orphan would fail to delete
	// (the emoji's row holds it) and count as an error, not vanish.
	counters, _ := row["counters"].(map[string]any)
	if counters["errors"] != "0" && counters["errors"] != float64(0) {
		t.Errorf("sweep counters %v, want no errors", counters)
	}
	server.get(casey, "/files/"+fileID).expectStatus(t, http.StatusOK)
}
