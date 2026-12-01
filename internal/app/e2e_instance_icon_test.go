package app_test

import (
	"encoding/base64"
	"image/png"
	"net/http"
	"strings"
	"testing"
	"time"
)

// The server's icon is set by an admin, published with the name once the
// normalise_image job has made it, and served to someone not signed in,
// which no other file is.
func TestE2EInstanceIcon(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	ada := site.person("ada")
	const (
		status = "stoop.instance.v1.InstanceService/GetInstanceStatus"
		upload = "stoop.files.v1.FileService/UploadInstanceIcon"
		remove = "stoop.files.v1.FileService/RemoveInstanceIcon"
	)
	picture := func(width, height int) map[string]any {
		return map[string]any{"data": base64.StdEncoding.EncodeToString(encodedPNG(t, width, height))}
	}
	published := func() string {
		t.Helper()
		return site.rpc("", status, map[string]any{}).expect(t, "ok").str("instanceIconFileId")
	}
	// awaitPublished waits for the job to make fileID the icon.
	awaitPublished := func(fileID string) {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for published() != fileID {
			if time.Now().After(deadline) {
				t.Fatalf("the status never carried icon %s; it carries %q", fileID, published())
			}
			time.Sleep(100 * time.Millisecond)
		}
	}

	if got := published(); got != "" {
		t.Errorf("a new server's icon = %q, want none", got)
	}

	// Only an admin sets or removes it.
	site.rpc(ada, upload, picture(64, 64)).expect(t, "permission_denied")
	site.rpc("", upload, picture(64, 64)).expect(t, "unauthenticated")
	site.rpc(ada, remove, map[string]any{}).expect(t, "permission_denied")
	site.rpc("", remove, map[string]any{}).expect(t, "unauthenticated")

	// What a space icon refuses, this refuses.
	site.rpc(casey, upload, map[string]any{"data": base64.StdEncoding.EncodeToString([]byte("just some text\n"))}).
		expect(t, "invalid_argument", "not a supported image")
	oversize := append(encodedPNG(t, 4, 4), make([]byte, 2<<20)...)
	site.rpc(casey, upload, map[string]any{"data": base64.StdEncoding.EncodeToString(oversize)}).
		expect(t, "invalid_argument", "2 MB or smaller")
	if got := published(); got != "" {
		t.Errorf("refused uploads left the icon %q", got)
	}

	first := site.rpc(casey, upload, picture(700, 100)).expect(t, "ok").str("fileId")
	if first == "" {
		t.Fatal("the upload answered no fileId")
	}
	awaitPublished(first)

	// Signed out, the icon loads: a 512 px PNG, cached by its id.
	served := site.get("", "/files/"+first).expectStatus(t, http.StatusOK)
	if got := served.header.Get("Content-Type"); got != "image/png" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := served.header.Get("Cache-Control"); got != "private, max-age=31536000, immutable" {
		t.Errorf("Cache-Control = %q", got)
	}
	if cfg, err := png.DecodeConfig(strings.NewReader(served.raw)); err != nil || cfg.Width != 512 || cfg.Height != 512 {
		t.Errorf("served icon: %v %dx%d, want 512x512", err, cfg.Width, cfg.Height)
	}
	site.get(ada, "/files/"+first).expectStatus(t, http.StatusOK)

	// Signed out, another kind of file is refused as before.
	avatar := site.rpc(ada, "stoop.files.v1.FileService/UploadAvatar", picture(64, 64)).expect(t, "ok").str("fileId")
	site.awaitFile(ada, "/files/"+avatar, 10*time.Second)
	site.get("", "/files/"+avatar).expectStatus(t, http.StatusUnauthorized)

	// A replacement has a new id, and the old one stops loading.
	second := site.rpc(casey, upload, picture(50, 50)).expect(t, "ok").str("fileId")
	if second == "" || second == first {
		t.Fatalf("the replacement's fileId = %q, the first was %q", second, first)
	}
	awaitPublished(second)
	site.get("", "/files/"+second).expectStatus(t, http.StatusOK)
	site.get("", "/files/"+first).expectStatus(t, http.StatusUnauthorized)

	// Removed, the status carries none and the file is gone.
	site.rpc(casey, remove, map[string]any{}).expect(t, "ok")
	if got := published(); got != "" {
		t.Errorf("a removed icon reads %q", got)
	}
	site.get("", "/files/"+second).expectStatus(t, http.StatusUnauthorized)
	site.get(casey, "/files/"+second).expectStatus(t, http.StatusNotFound)
	site.rpc(casey, remove, map[string]any{}).expect(t, "ok")
}
