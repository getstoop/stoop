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
	fixture := newSystemRows(t)
	fixture.svc.EnableCreations(kv.NewMemory(nil), "http://localhost", "test", "", nil)
	studio := func(ctx context.Context, op, app string) string {
		t.Helper()
		response, err := fixture.svc.Studio(ctx, connect.NewRequest(&chatv1.StudioRequest{SpaceId: fixture.spaceID, Operation: op, AppId: app}))
		if err != nil {
			t.Fatal(err)
		}
		return response.Msg.DesktopJson
	}
	var desk studioDesk
	if err := json.Unmarshal([]byte(studio(fixture.ada, "start", "")), &desk); err != nil {
		t.Fatal(err)
	}
	noteChat, fieldChat := desk.find("note").ChatID, desk.find("field").ChatID
	if noteChat == "" || fieldChat == "" || noteChat == fieldChat || noteChat == fixture.channel.ID {
		t.Fatal("conversations must be unique")
	}
	var again studioDesk
	if err := json.Unmarshal([]byte(studio(fixture.bea, "get", "")), &again); err != nil || again.find("note").ChatID != noteChat {
		t.Fatal("channel is not shared or durable", err)
	}
	if _, err := fixture.svc.CreateChannel(fixture.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Kind: chatv1.ChannelKind_CHANNEL_KIND_APP, Name: "fake"})); err == nil {
		t.Fatal("unbound app chat created")
	}
	if _, err := fixture.svc.DeleteChannel(fixture.ada, connect.NewRequest(&chatv1.DeleteChannelRequest{ChannelId: noteChat})); err == nil {
		t.Fatal("deleted conversation separately from app")
	}
	msg := fixture.send(fixture.ada, &chatv1.SendMessageRequest{ChannelId: noteChat, Content: "A message just for the notes"})
	channels, err := fixture.svc.ListChannels(fixture.bea, connect.NewRequest(&chatv1.ListChannelsRequest{SpaceId: fixture.spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.ContainsFunc(channels.Msg.Channels, func(c *chatv1.Channel) bool {
		return c.Id == noteChat && c.Kind == chatv1.ChannelKind_CHANNEL_KIND_APP && c.UnreadCount == 1
	}) {
		t.Fatal("app chat did not get an unread")
	}
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{ChannelId: noteChat, Content: "Reply", ReplyToMessageId: msg.Id})
	for id, want := range map[string]int{noteChat: 2, fieldChat: 0, fixture.channel.ID: 0} {
		list, err := fixture.svc.ListMessages(fixture.ada, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: id}))
		if err != nil || len(list.Msg.Messages) != want {
			t.Fatal("chat history interleaved", err)
		}
	}
	outsider := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: rowid.New(), Role: authctx.RoleMember, Credential: authctx.Credential{Kind: authctx.CredentialSession}})
	if _, err := fixture.svc.ListMessages(outsider, connect.NewRequest(&chatv1.ListMessagesRequest{ChannelId: noteChat})); err == nil {
		t.Fatal("nonmember read chat")
	}
	if _, err := fixture.svc.Studio(outsider, connect.NewRequest(&chatv1.StudioRequest{SpaceId: fixture.spaceID, Operation: "changes"})); err == nil {
		t.Fatal("nonmember read log")
	}
	private, err := fixture.svc.CreateChannel(fixture.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "quiet", Private: true}))
	if err != nil {
		t.Fatal(err)
	}
	public, err := fixture.svc.CreateChannel(fixture.ada, connect.NewRequest(&chatv1.CreateChannelRequest{SpaceId: fixture.spaceID, Name: "garden"}))
	if err != nil {
		t.Fatal(err)
	}
	order := func(ids ...string) {
		t.Helper()
		if _, err := fixture.svc.ReorderChannels(fixture.ada, connect.NewRequest(&chatv1.ReorderChannelsRequest{SpaceId: fixture.spaceID, ChannelIds: ids})); err != nil {
			t.Fatal(err)
		}
	}
	order(private.Msg.Channel.Id, fixture.channel.ID, public.Msg.Channel.Id)
	order(public.Msg.Channel.Id, fixture.channel.ID, private.Msg.Channel.Id)
	whole := studio(fixture.bea, "changes", "")
	if strings.Count(whole, "reordered public channels") != 1 || strings.Contains(whole, "quiet") || strings.Contains(whole, "just for the notes") || !strings.Contains(whole, "created #garden") || !strings.Contains(whole, "created Club notes") {
		t.Fatal(whole)
	}
	one := studio(fixture.bea, "changes", "field")
	if strings.Contains(one, "garden") || strings.Contains(one, "Club notes") || !strings.Contains(one, "created Minesweeper") {
		t.Fatal(one)
	}
}
