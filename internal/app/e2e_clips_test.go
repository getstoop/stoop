package app_test

import (
	"bytes"
	"encoding/base64"
	"mime/multipart"
	"net/http"
	"testing"
)

// uploadClip is upload with the clip's form fields beside the file.
func (h *harness) uploadClip(token, channelID, name, content string, fields map[string]string) reply {
	h.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("channel_id", channelID)
	for field, value := range fields {
		_ = form.WriteField(field, value)
	}
	part, _ := form.CreateFormFile("file", name)
	_, _ = part.Write([]byte(content))
	_ = form.Close()
	return h.post("/files/upload", form.FormDataContentType(), body.String(), "Authorization", "Bearer "+token)
}

// A clip's fields go in with the upload and come out on the message's
// attachment, through the real files-to-chat wiring.
func TestE2EClipFieldsReachTheAttachment(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	_, general := site.space(casey, "The Stoop")
	bars := base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{200}, 64))

	site.uploadClip(casey, general, "clip.bin", "sound", map[string]string{"clip": "podcast"}).
		expectStatus(t, http.StatusBadRequest)

	voice := site.uploadClip(casey, general, "clip.bin", "sound", map[string]string{
		"clip": "voice", "duration_ms": "42000", "waveform": bars,
	}).expectStatus(t, http.StatusCreated).str("id")
	plain := site.upload(casey, general, "notes.txt", "words").expectStatus(t, http.StatusCreated).str("id")
	site.rpc(casey, "stoop.chat.v1.ChatService/SendMessage", map[string]any{
		"channelId": general, "attachmentIds": []string{voice, plain},
	}).expect(t, "ok")

	var attachments []any
	for _, message := range site.messages(casey, general) {
		if found, _ := message["attachments"].([]any); len(found) == 2 {
			attachments = found
		}
	}
	if len(attachments) != 2 {
		t.Fatal("the message with two attachments is not listed")
	}
	clip, _ := attachments[0].(map[string]any)
	if clip["clip"] != "CLIP_KIND_VOICE" || clip["durationMs"] != float64(42000) || clip["waveform"] != bars {
		t.Errorf("voice clip on the wire: %v", clip)
	}
	// A plain file carries none of it: zero values are left off the JSON.
	file, _ := attachments[1].(map[string]any)
	for _, field := range []string{"clip", "durationMs", "waveform"} {
		if value, present := file[field]; present {
			t.Errorf("plain file carries %s = %v", field, value)
		}
	}

	quoted := site.rpc(casey, "stoop.chat.v1.ChatService/SendMessage", map[string]any{
		"channelId": general, "content": "listen", "replyToMessageId": site.messageWithAttachments(casey, general),
	}).expect(t, "ok")
	if got := quoted.str("message.replyTo.preview"); got != "📎 Voice clip, 0:42" {
		t.Errorf("reply quote = %q", got)
	}
}

// messageWithAttachments is the id of the channel's one message that
// carries files.
func (h *harness) messageWithAttachments(token, channelID string) string {
	h.t.Helper()
	for _, message := range h.messages(token, channelID) {
		if found, _ := message["attachments"].([]any); len(found) > 0 {
			id, _ := message["id"].(string)
			return id
		}
	}
	h.t.Fatal("no message with attachments")
	return ""
}
