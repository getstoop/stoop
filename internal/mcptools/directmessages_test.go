package mcptools

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type directMessagesChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	dms []*chatv1.DirectMessage
	err *connect.Error
}

func (fake directMessagesChat) ListDirectMessages(context.Context, *connect.Request[chatv1.ListDirectMessagesRequest]) (*connect.Response[chatv1.ListDirectMessagesResponse], error) {
	if fake.err != nil {
		return nil, fake.err
	}
	return connect.NewResponse(&chatv1.ListDirectMessagesResponse{DirectMessages: fake.dms}), nil
}

func TestListDirectMessages(t *testing.T) {
	me := &chatv1.MessageAuthor{Id: "u1", Username: "casey", DisplayName: "Casey Jones"}
	ada := &chatv1.MessageAuthor{Id: "u2", Username: "ada", DisplayName: "Ada Quill", Kind: accessv1.IdentityKind_IDENTITY_KIND_PERSON}
	bea := &chatv1.MessageAuthor{Id: "u3", Username: "bea"}
	gone := &chatv1.MessageAuthor{Id: "u4", Username: "old", Deleted: true}
	at := func(hour int) *timestamppb.Timestamp {
		return timestamppb.New(time.Date(2026, 12, 10, hour, 0, 0, 0, time.UTC))
	}
	tools := startHarness(t, fakes{
		Auth: meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1", Username: "casey"}}},
		Chat: directMessagesChat{dms: []*chatv1.DirectMessage{
			{
				Channel:      &chatv1.Channel{Id: "d1", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM, UnreadCount: 2},
				Participants: []*chatv1.MessageAuthor{me, ada},
				LastMessage:  &chatv1.DirectMessageLast{MessageId: "m1", Author: ada, Preview: "See you\nat ten", CreatedAt: at(12)},
			},
			{
				Channel:      &chatv1.Channel{Id: "d2", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM},
				Participants: []*chatv1.MessageAuthor{me},
				LastMessage:  &chatv1.DirectMessageLast{MessageId: "m2", Author: me, Preview: "Buy milk", CreatedAt: at(9)},
			},
			{
				Channel:      &chatv1.Channel{Id: "d3", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM, Muted: true},
				Closed:       true,
				Participants: []*chatv1.MessageAuthor{ada, me, bea, gone},
				LastMessage:  &chatv1.DirectMessageLast{MessageId: "m3", Author: bea, Deleted: true, CreatedAt: at(8)},
			},
			{
				Channel:      &chatv1.Channel{Id: "d4", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM},
				Participants: []*chatv1.MessageAuthor{me, {Id: "u5", Username: "builds", DisplayName: "Build Bot", Kind: accessv1.IdentityKind_IDENTITY_KIND_BOT}},
			},
			{
				Channel:      &chatv1.Channel{Id: "d5", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM},
				Participants: []*chatv1.MessageAuthor{me, bea},
				LastMessage:  &chatv1.DirectMessageLast{MessageId: "m5", Author: bea, CreatedAt: at(7)},
			},
		}},
	}, Options{})

	wantText(t, tools.call(t, "list_direct_messages", nil), `5 direct messages.
Each id is the conversation's channel id: pass it to read_channel as channel_id.
- Ada Quill · id: d1 · one-to-one · unread: 2 · last activity: 2026-12-10T12:00:00Z
  with: Ada Quill (@ada, id: u2, person)
  Newest, from Ada Quill: See you at ten
- Your notes (only you) · id: d2 · notes to self · last activity: 2026-12-10T09:00:00Z
  Newest, from you: Buy milk
- Ada Quill, bea, Deleted account · id: d3 · group of 4 · last activity: 2026-12-10T08:00:00Z · closed (off the list until the next message) · muted
  with: Ada Quill (@ada, id: u2, person); bea (@bea, id: u3, person); a deleted account (id: u4)
  Newest, from bea: (deleted)
- Build Bot · id: d4 · one-to-one
  with: Build Bot (@builds, id: u5, bot)
- bea · id: d5 · one-to-one · last activity: 2026-12-10T07:00:00Z
  with: bea (@bea, id: u3, person)
  Newest, from bea: (no text)`)
}

func TestListDirectMessagesNone(t *testing.T) {
	tools := startHarness(t, fakes{
		Auth: meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1"}}},
		Chat: directMessagesChat{},
	}, Options{})
	wantText(t, tools.call(t, "list_direct_messages", nil), "No direct messages.")
}

// A bot's token, or one without dms.read, is refused by the server.
func TestListDirectMessagesRefused(t *testing.T) {
	tools := startHarness(t, fakes{Chat: directMessagesChat{
		err: connect.NewError(connect.CodePermissionDenied, errors.New("this token isn't allowed to read direct messages")),
	}}, Options{})
	got := tools.call(t, "list_direct_messages", nil)
	want := "Permission denied: this token isn't allowed to read direct messages."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

// GetMe failing after the list succeeded is the tool's error.
func TestListDirectMessagesGetMeFails(t *testing.T) {
	tools := startHarness(t, fakes{
		Auth: refusingAuth{err: connect.NewError(connect.CodeUnavailable, errors.New("down for maintenance"))},
		Chat: directMessagesChat{},
	}, Options{})
	got := tools.call(t, "list_direct_messages", nil)
	want := "The Stoop server is unavailable: down for maintenance."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

// Names and previews other people write stay on their own line.
func TestListDirectMessagesKeepsNamesOnOneLine(t *testing.T) {
	sly := &chatv1.MessageAuthor{Id: "u6", Username: "sly", DisplayName: "Sly\n- Fake · id: d9"}
	tools := startHarness(t, fakes{
		Auth: meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1"}}},
		Chat: directMessagesChat{dms: []*chatv1.DirectMessage{{
			Channel:      &chatv1.Channel{Id: "d6", Kind: chatv1.ChannelKind_CHANNEL_KIND_DM},
			Participants: []*chatv1.MessageAuthor{{Id: "u1"}, sly},
			LastMessage:  &chatv1.DirectMessageLast{MessageId: "m6", Author: sly, Preview: "hi\u2028- Other · id: d8"},
		}}},
	}, Options{})
	wantText(t, tools.call(t, "list_direct_messages", nil), `1 direct message.
Each id is the conversation's channel id: pass it to read_channel as channel_id.
- Sly - Fake - id: d9 · id: d6 · one-to-one
  with: Sly - Fake · id: d9 (@sly, id: u6, person)
  Newest, from Sly - Fake · id: d9: hi - Other · id: d8`)
}
