package mcptools

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/gen/stoop/chat/v1/chatv1connect"
)

type searchChat struct {
	chatv1connect.UnimplementedChatServiceHandler
	spaceID  string
	found    *chatv1.SearchMessagesResponse
	requests chan *chatv1.SearchMessagesRequest
}

func (fake searchChat) SearchMessages(_ context.Context, req *connect.Request[chatv1.SearchMessagesRequest]) (*connect.Response[chatv1.SearchMessagesResponse], error) {
	if fake.requests != nil {
		fake.requests <- req.Msg
	}
	if req.Msg.GetSpaceId() != fake.spaceID {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("space not found"))
	}
	if req.Msg.GetQuery() == "from:@bob" {
		return nil, connect.NewError(connect.CodeInvalidArgument, errors.New("search for at least one word"))
	}
	return connect.NewResponse(fake.found), nil
}

func TestSearchMessages(t *testing.T) {
	requests := make(chan *chatv1.SearchMessagesRequest, 1)
	tools := startHarness(t, fakes{Chat: searchChat{spaceID: "s1", requests: requests, found: &chatv1.SearchMessagesResponse{
		HasOlder: true,
		Messages: []*chatv1.Message{
			{Id: "m9", ChannelId: "c2", Author: msgBob, CreatedAt: msgAt(9), Content: "the ladder is in the shed", ThreadRootId: "m1"},
			{Id: "m4", ChannelId: "c1", Author: msgAda, CreatedAt: msgAt(4), Content: "Who has a ladder?", Thread: &chatv1.ThreadSummary{ReplyCount: 2}},
		},
	}}}, Options{})

	wantText(t, tools.call(t, "search_messages", map[string]any{"space_id": "s1", "query": "ladder in:#general", "limit": 2}), `2 matches, newest first.
- Bob (@bob) · id: m9 · 2026-12-01T10:09:00Z · channel: c2 · in thread: m1
  the ladder is in the shed
- Ada Lovelace (@ada) · id: m4 · 2026-12-01T10:04:00Z · replies: 2 · channel: c1
  Who has a ladder?
Older matches: call search_messages again with the same input and before_id "m4".`)
	if got := <-requests; got.GetQuery() != "ladder in:#general" || got.GetLimit() != 2 || got.GetBeforeId() != "" {
		t.Errorf("request = %v", got)
	}
}

func TestSearchMessagesNothing(t *testing.T) {
	tools := startHarness(t, fakes{Chat: searchChat{spaceID: "s1", found: &chatv1.SearchMessagesResponse{}}}, Options{})
	wantText(t, tools.call(t, "search_messages", map[string]any{"space_id": "s1", "query": "kayak"}), "No matches.\nNo older matches.")
}

func TestSearchMessagesRefused(t *testing.T) {
	tools := startHarness(t, fakes{Chat: searchChat{spaceID: "s1"}}, Options{})
	got := tools.call(t, "search_messages", map[string]any{"space_id": "s1", "query": "from:@bob"})
	want := "The Stoop server refused the call: search for at least one word."
	if !got.IsError || got.Text != want {
		t.Errorf("got %+v, want error %q", got, want)
	}
	got = tools.call(t, "search_messages", map[string]any{"space_id": "s1", "query": ""})
	if !got.IsError || got.Text != "query is required: the words to look for." {
		t.Errorf("got %+v", got)
	}
}
