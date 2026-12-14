package mcptools

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

// deleteAuth answers GetMe as u1, the caller in these tests.
var deleteAuth = meAuth{me: &authv1.GetMeResponse{User: &authv1.User{Id: "u1", Username: "casey"}}}

func deleteAuthor(id string) *chatv1.MessageAuthor {
	return &chatv1.MessageAuthor{Id: id, Username: "user-" + id}
}

// deleteChannel is channel c1 as these tests read it: m1 is u1's, m2
// someone else's, m3 u1's with two replies, m4 u1's reply in thread r1,
// m5 a placeholder, m6 a system row u1 caused, m7 u1's poll.
var deleteChannel = map[string]*chatv1.Message{
	"m1": {Id: "m1", ChannelId: "c1", Author: deleteAuthor("u1"), Content: "Typo here"},
	"m2": {Id: "m2", ChannelId: "c1", Author: deleteAuthor("u2"), Content: "Not yours"},
	"m3": {Id: "m3", ChannelId: "c1", Author: deleteAuthor("u1"), Thread: &chatv1.ThreadSummary{ReplyCount: 2}},
	"r1": {Id: "r1", ChannelId: "c1", Author: deleteAuthor("u2"), Thread: &chatv1.ThreadSummary{ReplyCount: 1}},
	"m4": {Id: "m4", ChannelId: "c1", Author: deleteAuthor("u1"), ThreadRootId: "r1"},
	"m5": {Id: "m5", ChannelId: "c1", Author: deleteAuthor("u2"), Deleted: true, Thread: &chatv1.ThreadSummary{ReplyCount: 1}},
	"m6": {Id: "m6", ChannelId: "c1", Author: deleteAuthor("u1"), Event: &chatv1.SystemEvent{
		Kind: &chatv1.SystemEvent_MembersAdded{MembersAdded: &chatv1.MembersAdded{}},
	}},
	"m7": {Id: "m7", ChannelId: "c1", Author: deleteAuthor("u1"), Event: &chatv1.SystemEvent{
		Kind: &chatv1.SystemEvent_Poll{Poll: &chatv1.Poll{Question: "Lunch?"}},
	}},
}

// deleteChat answers around_id reads of deleteChannel as the server does,
// and accepts every delete, as it would for a moderator. answerWith, when
// set, is the message every read answers with instead.
type deleteChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	listed     *received[*chatv1.ListMessagesRequest]
	deleted    *received[*chatv1.DeleteMessageRequest]
	answerWith *chatv1.Message
	deleteErr  error
}

func newDeleteChat() deleteChat {
	return deleteChat{listed: &received[*chatv1.ListMessagesRequest]{}, deleted: &received[*chatv1.DeleteMessageRequest]{}}
}

func (fake deleteChat) ListMessages(_ context.Context, req *connect.Request[chatv1.ListMessagesRequest]) (*connect.Response[chatv1.ListMessagesResponse], error) {
	fake.listed.add(req.Msg)
	if fake.answerWith != nil {
		return connect.NewResponse(&chatv1.ListMessagesResponse{Messages: []*chatv1.Message{fake.answerWith}}), nil
	}
	target, ok := deleteChannel[req.Msg.GetAroundId()]
	if !ok || req.Msg.GetChannelId() != "c1" {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("message not found"))
	}
	switch {
	case target.GetThreadRootId() == req.Msg.GetThreadId():
		return connect.NewResponse(&chatv1.ListMessagesResponse{Messages: []*chatv1.Message{target}}), nil
	case req.Msg.GetThreadId() == "":
		// A reply shown only in its thread centres the channel on its root.
		root := target.GetThreadRootId()
		return connect.NewResponse(&chatv1.ListMessagesResponse{Messages: []*chatv1.Message{deleteChannel[root]}, ThreadRootId: root}), nil
	}
	return nil, connect.NewError(connect.CodeNotFound, errors.New("message not found"))
}

func (fake deleteChat) DeleteMessage(_ context.Context, req *connect.Request[chatv1.DeleteMessageRequest]) (*connect.Response[chatv1.DeleteMessageResponse], error) {
	fake.deleted.add(req.Msg)
	if fake.deleteErr != nil {
		return nil, fake.deleteErr
	}
	return connect.NewResponse(&chatv1.DeleteMessageResponse{}), nil
}

func (fake deleteChat) wantDeleted(t *testing.T, ids ...string) {
	t.Helper()
	got := fake.deleted.all()
	if len(got) != len(ids) {
		t.Fatalf("sent %d deletes (%v), want %d", len(got), got, len(ids))
	}
	for index, id := range ids {
		if want := (&chatv1.DeleteMessageRequest{MessageId: id}); !proto.Equal(got[index], want) {
			t.Errorf("delete %d: sent %v, want %v", index, got[index], want)
		}
	}
}

func (fake deleteChat) wantListed(t *testing.T, want ...*chatv1.ListMessagesRequest) {
	t.Helper()
	got := fake.listed.all()
	if len(got) != len(want) {
		t.Fatalf("sent %d reads (%v), want %d", len(got), got, len(want))
	}
	for index := range want {
		if !proto.Equal(got[index], want[index]) {
			t.Errorf("read %d: sent %v, want %v", index, got[index], want[index])
		}
	}
}

func callDelete(t *testing.T, fake deleteChat, auth meAuth, messageID string) toolCall {
	t.Helper()
	tools := startHarness(t, fakes{Auth: auth, Chat: fake}, Options{Write: true})
	return tools.call(t, "delete_message", map[string]any{"channel_id": "c1", "message_id": messageID})
}

func wantDeleteError(t *testing.T, got toolCall, want string) {
	t.Helper()
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
}

func TestDeleteMessage(t *testing.T) {
	fake := newDeleteChat()
	wantText(t, callDelete(t, fake, deleteAuth, "m1"), `Message deleted.
Id: m1
Channel: c1`)
	fake.wantListed(t, &chatv1.ListMessagesRequest{ChannelId: "c1", AroundId: "m1", Limit: 1})
	fake.wantDeleted(t, "m1")
}

func TestDeleteMessageWithReplies(t *testing.T) {
	fake := newDeleteChat()
	wantText(t, callDelete(t, fake, deleteAuth, "m3"), `Message deleted.
Id: m3
Channel: c1
It had replies, so it stays in the channel as a deleted placeholder and the replies remain.`)
	fake.wantDeleted(t, "m3")
}

// A reply shown only in its thread is read from that thread.
func TestDeleteMessageThreadReply(t *testing.T) {
	fake := newDeleteChat()
	wantText(t, callDelete(t, fake, deleteAuth, "m4"), `Message deleted.
Id: m4
Channel: c1
Thread: r1`)
	fake.wantListed(t,
		&chatv1.ListMessagesRequest{ChannelId: "c1", AroundId: "m4", Limit: 1},
		&chatv1.ListMessagesRequest{ChannelId: "c1", ThreadId: "r1", AroundId: "m4", Limit: 1},
	)
	fake.wantDeleted(t, "m4")
}

// The fake would delete it, as the server does for a moderator; the tool
// sends nothing.
func TestDeleteMessageSomeoneElses(t *testing.T) {
	fake := newDeleteChat()
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "m2"),
		"That message was written by someone else, so it was not deleted: this tool deletes only the account's own messages.")
	fake.wantDeleted(t)
}

// The root of a thread is someone else's even when a reply of u1's sits
// under it: asking for the root deletes nothing.
func TestDeleteMessageRootOfOwnReply(t *testing.T) {
	fake := newDeleteChat()
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "r1"),
		"That message was written by someone else, so it was not deleted: this tool deletes only the account's own messages.")
	fake.wantDeleted(t)
}

func TestDeleteMessageReadAnswersAnotherID(t *testing.T) {
	fake := newDeleteChat()
	fake.answerWith = deleteChannel["m1"]
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "m9"),
		"No message with that id was found in that channel, so nothing was deleted: it may have been deleted already, "+
			"or channel_id is not the channel it is in.")
	fake.wantDeleted(t)
}

func TestDeleteMessageAlreadyDeleted(t *testing.T) {
	fake := newDeleteChat()
	wantText(t, callDelete(t, fake, deleteAuth, "m5"), `The message was already deleted; nothing was sent.
Id: m5
Channel: c1`)
	fake.wantDeleted(t)
}

func TestDeleteMessageNotFound(t *testing.T) {
	fake := newDeleteChat()
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "gone"),
		"Not found: message not found. Ids come from the list tools. It may have been deleted already; nothing was deleted.")
	fake.wantDeleted(t)
}

func TestDeleteMessageUnknownAccount(t *testing.T) {
	fake := newDeleteChat()
	nobody := meAuth{me: &authv1.GetMeResponse{User: &authv1.User{}}}
	wantDeleteError(t, callDelete(t, fake, nobody, "m1"), "The account could not be identified, so nothing was deleted.")
	fake.wantListed(t)
	fake.wantDeleted(t)
}

// A system row u1 caused is for moderators; u1's poll is u1's own.
func TestDeleteMessageSystemRows(t *testing.T) {
	fake := newDeleteChat()
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "m6"),
		"That message is a system message, a record of something done in the channel, so it was not deleted: "+
			"this tool deletes only messages, polls, reminders and events the account wrote.")
	fake.wantDeleted(t)

	wantText(t, callDelete(t, fake, deleteAuth, "m7"), `Message deleted.
Id: m7
Channel: c1`)
	fake.wantDeleted(t, "m7")
}

func TestDeleteMessageRefused(t *testing.T) {
	fake := newDeleteChat()
	fake.deleteErr = connect.NewError(connect.CodeFailedPrecondition, errors.New("cancel this event before deleting it"))
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "m1"), "The Stoop server refused the call: cancel this event before deleting it.")
	fake.wantDeleted(t, "m1")
}

func TestDeleteMessageTimedOut(t *testing.T) {
	fake := newDeleteChat()
	fake.deleteErr = connect.NewError(connect.CodeDeadlineExceeded, errors.New("timed out"))
	wantDeleteError(t, callDelete(t, fake, deleteAuth, "m1"), "The call to the Stoop server was cancelled or timed out. "+
		"The message may or may not have been deleted: read the channel to check before trying again.")
	fake.wantDeleted(t, "m1")
}

func TestDeleteMessageRefusesEmptyInput(t *testing.T) {
	fake := newDeleteChat()
	tools := startHarness(t, fakes{Auth: deleteAuth, Chat: fake}, Options{Write: true})
	want := "channel_id and message_id are required: take them from read_channel, read_thread or search_messages."
	for _, args := range []map[string]any{
		{"channel_id": "", "message_id": "m1"},
		{"channel_id": "c1", "message_id": ""},
	} {
		wantDeleteError(t, tools.call(t, "delete_message", args), want)
	}
	fake.wantListed(t)
	fake.wantDeleted(t)
}
