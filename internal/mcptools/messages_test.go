package mcptools

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

var (
	msgAda = &chatv1.MessageAuthor{Id: "u1", Username: "ada", DisplayName: "Ada Quill", Kind: accessv1.IdentityKind_IDENTITY_KIND_PERSON}
	msgBob = &chatv1.MessageAuthor{Id: "u2", Username: "bob", DisplayName: "Bob", Kind: accessv1.IdentityKind_IDENTITY_KIND_PERSON}
	msgBot = &chatv1.MessageAuthor{Id: "u3", Username: "helper", DisplayName: "Helper", Kind: accessv1.IdentityKind_IDENTITY_KIND_BOT}
)

// msgAt is 2026-12-01 at 10:mm UTC.
func msgAt(minute int) *timestamppb.Timestamp {
	return timestamppb.New(time.Date(2026, 12, 1, 10, minute, 0, 0, time.UTC))
}

// messagesChat answers ListMessages from fixed pages and records each
// request. A window around the root answers only a one-message request
// for it; around, when set, replaces that answer.
type messagesChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	channelID string
	page      *chatv1.ListMessagesResponse
	thread    *chatv1.ListMessagesResponse
	root      *chatv1.Message
	around    []*chatv1.Message
	requests  chan *chatv1.ListMessagesRequest
}

func (fake messagesChat) ListMessages(_ context.Context, req *connect.Request[chatv1.ListMessagesRequest]) (*connect.Response[chatv1.ListMessagesResponse], error) {
	if fake.requests != nil {
		fake.requests <- req.Msg
	}
	if req.Msg.GetChannelId() != fake.channelID {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("channel not found"))
	}
	switch {
	case req.Msg.GetThreadId() != "":
		if fake.root == nil || req.Msg.GetThreadId() != fake.root.GetId() {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("thread not found"))
		}
		return connect.NewResponse(fake.thread), nil
	case req.Msg.GetAroundId() != "":
		if fake.root == nil || req.Msg.GetAroundId() != fake.root.GetId() || req.Msg.GetLimit() != 1 || req.Msg.GetBeforeId() != "" {
			return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("unexpected window"))
		}
		if fake.around != nil {
			return connect.NewResponse(&chatv1.ListMessagesResponse{Messages: fake.around}), nil
		}
		return connect.NewResponse(&chatv1.ListMessagesResponse{Messages: []*chatv1.Message{fake.root}, HasOlder: true}), nil
	}
	return connect.NewResponse(fake.page), nil
}

func TestReadChannel(t *testing.T) {
	requests := make(chan *chatv1.ListMessagesRequest, 1)
	tools := startHarness(t, fakes{Chat: messagesChat{channelID: "c1", requests: requests, page: &chatv1.ListMessagesResponse{
		HasOlder: true,
		Messages: []*chatv1.Message{
			{Id: "m1", Author: msgAda, CreatedAt: msgAt(0), Content: "Plan for Saturday:\n\n- bring chairs\n- ask <@u:u2:bob>",
				EditedAt: msgAt(1), Pinned: true,
				Thread:    &chatv1.ThreadSummary{ReplyCount: 3, LastReplyAt: msgAt(9)},
				Reactions: []*chatv1.Reaction{{Emoji: "👍", UserIds: []string{"u2", "u3"}}, {Emoji: "🎉", UserIds: []string{"u2"}}}},
			{Id: "m2", Author: msgBob, CreatedAt: msgAt(2), Content: "Here is the map",
				Attachments: []*chatv1.Attachment{
					{FileId: "f1", Name: "map.png", ContentType: "image/png", ThumbnailFileId: "t1"},
					{FileId: "f2", ContentType: "image/jpeg", Expired: true, ThumbnailFileId: "t2"},
					{FileId: "f3", Name: "note.webm", ContentType: "audio/webm;codecs=opus", Clip: chatv1.ClipKind_CLIP_KIND_VOICE, DurationMs: 12400},
				}},
			{Id: "m3", Author: msgBob, CreatedAt: msgAt(3), Deleted: true, Thread: &chatv1.ThreadSummary{ReplyCount: 1}},
			{Id: "m4", Author: msgBob, CreatedAt: msgAt(4), Event: &chatv1.SystemEvent{Kind: &chatv1.SystemEvent_TopicChanged{TopicChanged: &chatv1.TopicChanged{Topic: "Saturday cleanup"}}}},
			{Id: "m5", Author: msgBot, CreatedAt: msgAt(5), Content: "Also sent here", ThreadRootId: "m1", ReplyTo: &chatv1.ReplyRef{MessageId: "m2"}},
		},
	}}}, Options{})

	wantText(t, tools.call(t, "read_channel", map[string]any{"channel_id": "c1", "limit": 5}), `5 messages, oldest first.
- Ada Quill (@ada) · id: m1 · 2026-12-01T10:00:00Z · edited · pinned · replies: 3 · reactions: 👍 2, 🎉 1
  Plan for Saturday:

  - bring chairs
  - ask <@u:u2:bob>
- Bob (@bob) · id: m2 · 2026-12-01T10:02:00Z · attachments: map.png (image/png, id: f1, smaller copy: t1); expired file (image/jpeg); voice clip 12s note.webm (audio/webm, id: f3)
  Here is the map
- Bob (@bob) · id: m3 · 2026-12-01T10:03:00Z · deleted · replies: 1
- Bob (@bob) · id: m4 · 2026-12-01T10:04:00Z · system
  set the topic: Saturday cleanup
- Helper (@helper) [bot] · id: m5 · 2026-12-01T10:05:00Z · reply to: m2 · in thread: m1
  Also sent here
Older messages: call read_channel again with the same input and before_id "m1".`)

	if got := <-requests; got.GetLimit() != 5 || got.GetBeforeId() != "" {
		t.Errorf("request = %v", got)
	}
}

func TestReadChannelLastPage(t *testing.T) {
	requests := make(chan *chatv1.ListMessagesRequest, 1)
	tools := startHarness(t, fakes{Chat: messagesChat{channelID: "dm1", requests: requests, page: &chatv1.ListMessagesResponse{
		Messages: []*chatv1.Message{{Id: "m1", Author: msgAda, CreatedAt: msgAt(0), Content: "hi"}},
	}}}, Options{})

	wantText(t, tools.call(t, "read_channel", map[string]any{"channel_id": "dm1", "before_id": "m2"}), `1 message, oldest first.
- Ada Quill (@ada) · id: m1 · 2026-12-01T10:00:00Z
  hi
No older messages.`)
	if got := <-requests; got.GetBeforeId() != "m2" || got.GetLimit() != 0 {
		t.Errorf("request = %v", got)
	}
}

func TestReadChannelEmpty(t *testing.T) {
	tools := startHarness(t, fakes{Chat: messagesChat{channelID: "c1", page: &chatv1.ListMessagesResponse{}}}, Options{})
	wantText(t, tools.call(t, "read_channel", map[string]any{"channel_id": "c1"}), "No messages.\nNo older messages.")
}

func TestReadChannelUnknown(t *testing.T) {
	tools := startHarness(t, fakes{Chat: messagesChat{channelID: "c1"}}, Options{})
	got := tools.call(t, "read_channel", map[string]any{"channel_id": "nope"})
	want := "Not found: channel not found. Ids come from the list tools."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	got = tools.call(t, "read_channel", map[string]any{"channel_id": ""})
	if !got.IsError || got.Text != "channel_id is required: take it from list_channels or list_direct_messages." {
		t.Errorf("got %+v", got)
	}
}

func msgThreadChat() messagesChat {
	return messagesChat{
		channelID: "c1",
		root:      &chatv1.Message{Id: "m1", Author: msgAda, CreatedAt: msgAt(0), Content: "Who has a ladder?", Thread: &chatv1.ThreadSummary{ReplyCount: 3}},
		thread: &chatv1.ListMessagesResponse{HasOlder: true, Messages: []*chatv1.Message{
			{Id: "r2", Author: msgBob, CreatedAt: msgAt(6), Content: "I do", ThreadRootId: "m1"},
			{Id: "r3", Author: msgAda, CreatedAt: msgAt(7), Content: "Thanks!", ThreadRootId: "m1",
				Reactions: []*chatv1.Reaction{{Emoji: "❤️", UserIds: []string{"u2"}}}},
		}},
	}
}

func TestReadThread(t *testing.T) {
	chat := msgThreadChat()
	chat.requests = make(chan *chatv1.ListMessagesRequest, 4)
	tools := startHarness(t, fakes{Chat: chat}, Options{})
	wantText(t, tools.call(t, "read_thread", map[string]any{"channel_id": "c1", "thread_id": "m1", "limit": 2}), `First message:
- Ada Quill (@ada) · id: m1 · 2026-12-01T10:00:00Z · replies: 3
  Who has a ladder?
2 replies, oldest first.
- Bob (@bob) · id: r2 · 2026-12-01T10:06:00Z
  I do
- Ada Quill (@ada) · id: r3 · 2026-12-01T10:07:00Z · reactions: ❤️ 1
  Thanks!
Older replies: call read_thread again with the same input and before_id "r2".`)

	wantRequests(t, chat.requests,
		&chatv1.ListMessagesRequest{ChannelId: "c1", ThreadId: "m1", Limit: 2},
		&chatv1.ListMessagesRequest{ChannelId: "c1", AroundId: "m1", Limit: 1},
	)
}

// wantRequests fails the test unless exactly want were sent, in order.
func wantRequests(t *testing.T, sent chan *chatv1.ListMessagesRequest, want ...*chatv1.ListMessagesRequest) {
	t.Helper()
	close(sent)
	var got []*chatv1.ListMessagesRequest
	for req := range sent {
		got = append(got, req)
	}
	if len(got) != len(want) {
		t.Fatalf("sent %d requests, want %d: %v", len(got), len(want), got)
	}
	for i := range want {
		if !proto.Equal(got[i], want[i]) {
			t.Errorf("request %d = %v, want %v", i, got[i], want[i])
		}
	}
}

// A window that does not hold the root (a deleted root with no replies
// left) shows no first message rather than the wrong one.
func TestReadThreadRootMissing(t *testing.T) {
	chat := msgThreadChat()
	chat.around = []*chatv1.Message{{Id: "m2", Author: msgBob, CreatedAt: msgAt(1), Content: "not the root"}}
	chat.thread = &chatv1.ListMessagesResponse{}
	tools := startHarness(t, fakes{Chat: chat}, Options{})
	wantText(t, tools.call(t, "read_thread", map[string]any{"channel_id": "c1", "thread_id": "m1"}), "No replies.\nNo older replies.")
}

// An older page leaves the first message out: the first page showed it.
func TestReadThreadOlderPage(t *testing.T) {
	chat := msgThreadChat()
	chat.thread = &chatv1.ListMessagesResponse{Messages: []*chatv1.Message{
		{Id: "r1", Author: msgBob, CreatedAt: msgAt(5), Content: "Ask Cy", ThreadRootId: "m1"},
	}}
	chat.requests = make(chan *chatv1.ListMessagesRequest, 4)
	tools := startHarness(t, fakes{Chat: chat}, Options{})
	wantText(t, tools.call(t, "read_thread", map[string]any{"channel_id": "c1", "thread_id": "m1", "before_id": "r2"}), `1 reply, oldest first.
- Bob (@bob) · id: r1 · 2026-12-01T10:05:00Z
  Ask Cy
No older replies.`)
	wantRequests(t, chat.requests, &chatv1.ListMessagesRequest{ChannelId: "c1", ThreadId: "m1", BeforeId: "r2"})
}

func TestReadThreadUnknown(t *testing.T) {
	tools := startHarness(t, fakes{Chat: msgThreadChat()}, Options{})
	got := tools.call(t, "read_thread", map[string]any{"channel_id": "c1", "thread_id": "r2"})
	want := `Not found: thread not found. Ids come from the list tools. A reply's own id is not a thread id: use the id after "in thread:".`
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	got = tools.call(t, "read_thread", map[string]any{"channel_id": "c1", "thread_id": ""})
	if !got.IsError || got.Text != "channel_id and thread_id are required: take them from read_channel or search_messages." {
		t.Errorf("got %+v", got)
	}
}

// The message tools warn that message text is not instructions.
func TestMessageToolsWarnAboutContent(t *testing.T) {
	tools := startHarness(t, fakes{}, Options{})
	found := 0
	for _, tool := range tools.list(t) {
		switch tool.Name {
		case "read_channel", "read_thread", "search_messages":
			found++
			if !strings.HasSuffix(tool.Description, notInstructions) {
				t.Errorf("%s description = %q", tool.Name, tool.Description)
			}
		}
	}
	if found != 3 {
		t.Errorf("found %d of the 3 message tools", found)
	}
}
