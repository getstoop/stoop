package chat

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/kv"
	"github.com/getstoop/stoop/internal/rowid"
)

func TestStudioConversations(t *testing.T) {
	f := newSystemRows(t)
	f.svc.EnableCreations(kv.NewMemory(nil), "http://localhost", "test", "", nil)
	studio := func(ctx context.Context, op, app string) string {
		t.Helper()
		r, err := f.svc.Studio(ctx, connect.NewRequest(&chatv1.StudioRequest{SpaceId: f.spaceID, Operation: op, AppId: app}))
		if err != nil {
			t.Fatal(err)
		}
		return r.Msg.DesktopJson
	}
	var desk studioDesk
	if err := json.Unmarshal([]byte(studio(f.ada, "start", "")), &desk); err != nil {
		t.Fatal(err)
	}
	a, b := desk.find("note").ChatID, desk.find("field").ChatID
	if a == "" || b == "" || a == b || a == f.channel.ID {
		t.Fatal("conversations must be unique")
	}
	var again studioDesk
	if err := json.Unmarshal([]byte(studio(f.bea, "get", "")), &again); err != nil || again.find("note").ChatID != a {
		t.Fatal("channel is not shared or durable", err)
	}
	if _, err := f.svc.CreateChannel(f.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: f.spaceID, Kind: chatv1.ChannelKind_CHANNEL_KIND_APP, Name: "fake"})); err == nil {
		t.Fatal("unbound app chat created")
	}
	if _, err := f.svc.DeleteChannel(f.ada, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: a})); err == nil {
		t.Fatal("deleted conversation separately from app")
	}
	msg := f.send(f.ada, &chatv1.SendMessageRequest{ChannelId: a, Content: "A message just for the notes"})
	channels, err := f.svc.ListChannels(f.bea, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: f.spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(channels.Msg.Channels, func(c *chatv1.Channel) bool {
		return c.Id == a && c.Kind == chatv1.ChannelKind_CHANNEL_KIND_APP && c.UnreadCount == 1
	}) {
		t.Fatal("app chat did not get an unread")
	}
	f.send(f.bea, &chatv1.SendMessageRequest{ChannelId: a, Content: "Reply", ReplyToMessageId: msg.Id})
	for id, want := range map[string]int{a: 2, b: 0, f.channel.ID: 0} {
		list, err := f.svc.ListMessages(f.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: id}))
		if err != nil || len(list.Msg.Messages) != want {
			t.Fatal("chat history interleaved", err)
		}
	}
	outsider := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: rowid.New(), Role: authctx.RoleMember, Credential: authctx.Credential{Kind: authctx.CredentialSession}})
	if _, err := f.svc.ListMessages(outsider, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: a})); err == nil {
		t.Fatal("nonmember read chat")
	}
	if _, err := f.svc.Studio(outsider, connect.NewRequest(&chatv1.StudioRequest{SpaceId: f.spaceID, Operation: "changes"})); err == nil {
		t.Fatal("nonmember read log")
	}
	private, err := f.svc.CreateChannel(f.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: f.spaceID, Name: "quiet", Private: true}))
	if err != nil {
		t.Fatal(err)
	}
	public, err := f.svc.CreateChannel(f.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: f.spaceID, Name: "garden"}))
	if err != nil {
		t.Fatal(err)
	}
	order := func(ids ...string) {
		t.Helper()
		if _, err := f.svc.ReorderChannels(f.ada, connect.NewRequest(&chatv1.ReorderChannelsRequest{SpaceId: f.spaceID, ChannelIds: ids})); err != nil {
			t.Fatal(err)
		}
	}
	order(private.Msg.Channel.Id, f.channel.ID, public.Msg.Channel.Id)
	order(public.Msg.Channel.Id, f.channel.ID, private.Msg.Channel.Id)
	whole := studio(f.bea, "changes", "")
	if strings.Count(whole, "reordered public channels") != 1 || strings.Contains(whole, "quiet") || strings.Contains(whole, "just for the notes") || !strings.Contains(whole, "created #garden") || !strings.Contains(whole, "created Club notes") {
		t.Fatal(whole)
	}
	one := studio(f.bea, "changes", "field")
	if strings.Contains(one, "garden") || strings.Contains(one, "Club notes") || !strings.Contains(one, "created Minesweeper") {
		t.Fatal(one)
	}
}
