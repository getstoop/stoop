package chat_test

import (
	"fmt"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
	"github.com/getstoop/stoop/internal/authctx"
)

// TestListMessagesModes covers the three ways to page a channel: backwards
// from the newest (before_id), forwards (after_id) and a window centred on
// one message (around_id), plus the has_older/has_newer hints the client's
// window model relies on.
func TestListMessagesModes(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	sp, _ := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	channelID := sp.Msg.DefaultChannel.Id
	other, _ := svc.CreateChannel(owner, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: sp.Msg.Space.Id, Name: "other"}))

	ids := make([]string, 0, 12)
	for index := range 12 {
		content := fmt.Sprintf("m%d", index)
		var reply string
		if index == 11 {
			reply = ids[1] // the newest message quotes an early one
		}
		res, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{
			ChannelId: channelID, Content: content, ReplyToMessageId: reply,
		}))
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, res.Msg.Message.Id)
	}
	elsewhere, _ := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: other.Msg.Channel.Id, Content: "not here"}))

	list := func(req *chatv1.ListMessagesRequest) *chatv1.ListMessagesResponse {
		t.Helper()
		req.ChannelId = channelID
		res, err := svc.ListMessages(owner, connect.NewRequest(req))
		if err != nil {
			t.Fatalf("ListMessages(%+v): %v", req, err)
		}
		return res.Msg
	}
	contents := func(msgs []*chatv1.Message) []string {
		out := make([]string, len(msgs))
		for index, message := range msgs {
			out[index] = message.Content
		}
		return out
	}
	expect := func(name string, got *chatv1.ListMessagesResponse, want []string, older, newer bool) {
		t.Helper()
		if listed := contents(got.Messages); fmt.Sprint(listed) != fmt.Sprint(want) {
			t.Errorf("%s: messages = %v, want %v", name, listed, want)
		}
		if got.HasOlder != older || got.HasNewer != newer {
			t.Errorf("%s: has_older=%v has_newer=%v, want %v/%v", name, got.HasOlder, got.HasNewer, older, newer)
		}
	}

	// Newest page: the page realtime extends, so has_newer is false.
	expect("newest", list(&chatv1.ListMessagesRequest{Limit: 4}), []string{"m8", "m9", "m10", "m11"}, true, false)
	// Backwards from m8; a short final page reports no older messages.
	expect("before", list(&chatv1.ListMessagesRequest{Limit: 4, BeforeId: ids[8]}), []string{"m4", "m5", "m6", "m7"}, true, true)
	expect("before-end", list(&chatv1.ListMessagesRequest{Limit: 5, BeforeId: ids[4]}), []string{"m0", "m1", "m2", "m3"}, false, true)

	// Forwards from m3: strictly newer, oldest-first.
	expect("after", list(&chatv1.ListMessagesRequest{Limit: 4, AfterId: ids[3]}), []string{"m4", "m5", "m6", "m7"}, true, true)
	expect("after-end", list(&chatv1.ListMessagesRequest{Limit: 4, AfterId: ids[9]}), []string{"m10", "m11"}, true, false)

	// Around m6 with limit 5: two older, the target, two newer.
	expect("around", list(&chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[6]}), []string{"m4", "m5", "m6", "m7", "m8"}, true, true)
	// Around the first message: nothing older, so has_older is false.
	expect("around-start", list(&chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[0]}), []string{"m0", "m1", "m2"}, false, true)
	// Around the newest: the window reaches the live end.
	expect("around-end", list(&chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[11]}), []string{"m9", "m10", "m11"}, true, false)
	// The window is fully hydrated: the quoted message travels with the row.
	if last := list(&chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[11]}).Messages[2]; last.ReplyTo == nil || last.ReplyTo.Preview != "m1" {
		t.Errorf("around window lost the reply quote: %+v", last.ReplyTo)
	}

	// A message from another channel (or a bogus id) is NotFound, not a leak.
	for _, id := range []string{elsewhere.Msg.Message.Id, "00000000-0000-7000-8000-000000000000"} {
		_, err := svc.ListMessages(owner, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID, AroundId: id}))
		apierrtest.ExpectCode(t, err, connect.CodeNotFound, fmt.Sprintf("around %s", id))
	}
	// The modes don't combine.
	_, err := svc.ListMessages(owner, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: channelID, BeforeId: ids[5], AfterId: ids[2]}))
	apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, "before+after")
}

// TestListMessagesFullPages: a page that comes back exactly full reports
// more only when there is more, at both edges and in a thread.
func TestListMessagesFullPages(t *testing.T) {
	pool, _, svc := newTestService(t)
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	channelID := sp.Msg.DefaultChannel.Id
	post := func(prefix, rootID string, count int) []string {
		t.Helper()
		ids := make([]string, count)
		for index := range ids {
			res, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{
				ChannelId: channelID, Content: fmt.Sprintf("%s%d", prefix, index), ThreadRootId: rootID,
			}))
			if err != nil {
				t.Fatal(err)
			}
			ids[index] = res.Msg.Message.Id
		}
		return ids
	}
	ids := post("m", "", 6)
	root := ids[5]
	replies := post("r", root, 4)

	for _, tc := range []struct {
		name         string
		req          *chatv1.ListMessagesRequest
		want         string
		older, newer bool
	}{
		{"newest, all of it", &chatv1.ListMessagesRequest{Limit: 6}, "[m0 m1 m2 m3 m4 m5]", false, false},
		{"newest, one older", &chatv1.ListMessagesRequest{Limit: 5}, "[m1 m2 m3 m4 m5]", true, false},
		{"before, nothing older", &chatv1.ListMessagesRequest{Limit: 4, BeforeId: ids[4]}, "[m0 m1 m2 m3]", false, true},
		{"before, one older", &chatv1.ListMessagesRequest{Limit: 3, BeforeId: ids[4]}, "[m1 m2 m3]", true, true},
		{"after, nothing newer", &chatv1.ListMessagesRequest{Limit: 4, AfterId: ids[1]}, "[m2 m3 m4 m5]", true, false},
		{"after, one newer", &chatv1.ListMessagesRequest{Limit: 3, AfterId: ids[1]}, "[m2 m3 m4]", true, true},
		{"around, nothing beyond either half", &chatv1.ListMessagesRequest{Limit: 6, AroundId: ids[3]}, "[m0 m1 m2 m3 m4 m5]", false, false},
		{"around, one older", &chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[3]}, "[m1 m2 m3 m4 m5]", true, false},
		{"around, one newer", &chatv1.ListMessagesRequest{Limit: 5, AroundId: ids[2]}, "[m0 m1 m2 m3 m4]", false, true},
		{"around, the first message alone", &chatv1.ListMessagesRequest{Limit: 1, AroundId: ids[0]}, "[m0]", false, true},
		{"around, the newest message alone", &chatv1.ListMessagesRequest{Limit: 1, AroundId: ids[5]}, "[m5]", true, false},
		{"thread, all of it", &chatv1.ListMessagesRequest{ThreadId: root, Limit: 4}, "[r0 r1 r2 r3]", false, false},
		{"thread, one older", &chatv1.ListMessagesRequest{ThreadId: root, Limit: 3}, "[r1 r2 r3]", true, false},
		{"thread after, nothing newer", &chatv1.ListMessagesRequest{ThreadId: root, Limit: 3, AfterId: replies[0]}, "[r1 r2 r3]", true, false},
		{"thread after, one newer", &chatv1.ListMessagesRequest{ThreadId: root, Limit: 2, AfterId: replies[0]}, "[r1 r2]", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			tc.req.ChannelId = channelID
			res, err := svc.ListMessages(owner, connect.NewRequest(tc.req))
			if err != nil {
				t.Fatal(err)
			}
			listed := make([]string, len(res.Msg.Messages))
			for index, message := range res.Msg.Messages {
				listed[index] = message.Content
			}
			if fmt.Sprint(listed) != tc.want {
				t.Errorf("messages = %v, want %v", listed, tc.want)
			}
			if res.Msg.HasOlder != tc.older || res.Msg.HasNewer != tc.newer {
				t.Errorf("has_older=%v has_newer=%v, want %v/%v", res.Msg.HasOlder, res.Msg.HasNewer, tc.older, tc.newer)
			}
		})
	}
}
