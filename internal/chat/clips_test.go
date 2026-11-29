package chat_test

import (
	"bytes"
	"context"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A clip's kind, length and waveform travel with the attachment, on the
// send's answer and in a listing; a reply quote and an activity row name
// it by kind and length.
func TestClipAttachments(t *testing.T) {
	pool, bus, svc := newTestService(t)
	svc.UseFiles(&dbFiles{pool: pool})
	ada := newUser(t, pool, "ada", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	created, err := svc.CreateSpace(ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := created.Msg.Space.Id, created.Msg.DefaultChannel.Id
	joinSpace(t, svc, ada, spaceID, bea)
	adaSub := bus.Subscribe("user:" + authctx.UserID(ada))
	defer adaSub.Close()

	bars := bytes.Repeat([]byte{9}, 64)
	clip := func(name, kind string, durationMs *int32, waveform []byte) string {
		id := newFile(t, pool, bea, spaceID, "attachment", name)
		if _, err := pool.Exec(context.Background(),
			`UPDATE files SET clip = $2, duration_ms = $3, waveform = $4 WHERE id = $1`, id, kind, durationMs, waveform); err != nil {
			t.Fatal(err)
		}
		return id
	}
	length := func(durationMs int32) *int32 { return &durationMs }
	send := func(request *chatv1.SendMessageRequest) *chatv1.Message {
		t.Helper()
		request.ChannelId = channelID
		sent, err := svc.SendMessage(bea, connect.NewRequest(request))
		if err != nil {
			t.Fatal(err)
		}
		return sent.Msg.Message
	}

	voice := send(&chatv1.SendMessageRequest{AttachmentIds: []string{clip("clip.m4a", "voice", length(42_000), bars)}})
	camera := send(&chatv1.SendMessageRequest{AttachmentIds: []string{clip("clip.mp4", "camera", length(18_000), nil)}})
	screen := send(&chatv1.SendMessageRequest{AttachmentIds: []string{clip("screen.mp4", "screen", nil, nil)}})
	plain := send(&chatv1.SendMessageRequest{AttachmentIds: []string{newFile(t, pool, bea, spaceID, "attachment", "report.txt")}})

	listed, err := svc.ListMessages(ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]*chatv1.Message{}
	for _, message := range listed.Msg.Messages {
		byID[message.Id] = message
	}
	cases := []struct {
		name       string
		sent       *chatv1.Message
		kind       chatv1.ClipKind
		durationMs int32
		waveform   []byte
	}{
		{"voice", voice, chatv1.ClipKind_CLIP_KIND_VOICE, 42_000, bars},
		{"camera", camera, chatv1.ClipKind_CLIP_KIND_CAMERA, 18_000, nil},
		{"screen, length unknown", screen, chatv1.ClipKind_CLIP_KIND_SCREEN, 0, nil},
		{"a plain file", plain, chatv1.ClipKind_CLIP_KIND_UNSPECIFIED, 0, nil},
	}
	for _, testCase := range cases {
		for from, message := range map[string]*chatv1.Message{"send": testCase.sent, "list": byID[testCase.sent.Id]} {
			if message == nil || len(message.Attachments) != 1 {
				t.Fatalf("%s from %s: %+v", testCase.name, from, message)
			}
			got := message.Attachments[0]
			if got.Clip != testCase.kind || got.DurationMs != testCase.durationMs || !bytes.Equal(got.Waveform, testCase.waveform) {
				t.Errorf("%s from %s: clip %v, %d ms, waveform %v", testCase.name, from, got.Clip, got.DurationMs, got.Waveform)
			}
		}
	}

	// A reply to a clip quotes it by kind and length, not file name.
	quoting := send(&chatv1.SendMessageRequest{Content: "ha", ReplyToMessageId: voice.Id})
	if got := quoting.ReplyTo.GetPreview(); got != "📎 Voice clip, 0:42" {
		t.Errorf("reply quote of a voice clip = %q", got)
	}
	listed, err = svc.ListMessages(ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if err != nil {
		t.Fatal(err)
	}
	if last := listed.Msg.Messages[len(listed.Msg.Messages)-1]; last.ReplyTo.GetPreview() != "📎 Voice clip, 0:42" {
		t.Errorf("listed reply quote of a voice clip = %q", last.ReplyTo.GetPreview())
	}

	// Once retention has expired a clip its row holds none of it (as
	// ExpireFiles leaves it), and neither does the attachment.
	if _, err := pool.Exec(context.Background(),
		`UPDATE files SET expired_at = now(), name = '', clip = NULL, duration_ms = NULL, waveform = NULL WHERE id = $1`,
		voice.Attachments[0].FileId); err != nil {
		t.Fatal(err)
	}
	listed, err = svc.ListMessages(ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID}))
	if err != nil {
		t.Fatal(err)
	}
	for _, message := range listed.Msg.Messages {
		if message.Id == voice.Id {
			gone := message.Attachments[0]
			if !gone.Expired || gone.Clip != chatv1.ClipKind_CLIP_KIND_UNSPECIFIED || gone.DurationMs != 0 || len(gone.Waveform) != 0 {
				t.Errorf("expired voice clip on the wire: %+v", gone)
			}
		}
		if message.Id == quoting.Id && message.ReplyTo.GetPreview() != "📎 Expired attachment" {
			t.Errorf("quote of an expired voice clip = %q", message.ReplyTo.GetPreview())
		}
	}

	// A clip sent as a reply reaches the activity row the same way.
	asked, err := svc.SendMessage(ada, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "show me?"}))
	if err != nil {
		t.Fatal(err)
	}
	send(&chatv1.SendMessageRequest{
		ReplyToMessageId: asked.Msg.Message.Id,
		AttachmentIds:    []string{clip("screen.mp4", "screen", length(151_000), nil)},
	})
	if item := nextActivityItem(t, adaSub).Item; item.Preview != "📎 Screen recording, 2:31" {
		t.Errorf("activity preview of a screen recording = %q", item.Preview)
	}
}
