package chat

import (
	"context"
	"errors"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// postingPath is one way a person posts: prepare makes what the post
// needs (a poll to close, an event to change) and returns it; post posts
// as author and returns the posted row's id. channel and thread say which
// of the author's markers a post from the app moves.
type postingPath struct {
	name            string
	prepare         func(fixture *systemRows, rootID string) *chatv1.Message
	post            func(fixture *systemRows, author context.Context, prepared *chatv1.Message, rootID string) string
	channel, thread bool
}

func postingPaths() []postingPath {
	newPoll := func(fixture *systemRows, _ string) *chatv1.Message {
		return fixture.poll(fixture.ada, &chatv1.CreatePollRequest{Question: "Friday?", Options: []string{"yes", "no"}})
	}
	newEvent := func(fixture *systemRows, _ string) *chatv1.Message {
		return fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	}
	none := func(*systemRows, string) *chatv1.Message { return nil }
	return []postingPath{
		{name: "a message", channel: true, prepare: none,
			post: func(fixture *systemRows, author context.Context, _ *chatv1.Message, _ string) string {
				return fixture.send(author, &chatv1.SendMessageRequest{Content: "hello"}).Id
			}},
		{name: "a thread reply", thread: true, prepare: none,
			post: func(fixture *systemRows, author context.Context, _ *chatv1.Message, rootID string) string {
				return fixture.send(author, &chatv1.SendMessageRequest{Content: "me too", ThreadRootId: rootID}).Id
			}},
		{name: "a reply also sent to the channel", channel: true, thread: true, prepare: none,
			post: func(fixture *systemRows, author context.Context, _ *chatv1.Message, rootID string) string {
				return fixture.send(author, &chatv1.SendMessageRequest{Content: "me too", ThreadRootId: rootID, AlsoSendToChannel: true}).Id
			}},
		{name: "a poll", channel: true, prepare: none,
			post: func(fixture *systemRows, author context.Context, _ *chatv1.Message, _ string) string {
				return fixture.poll(author, &chatv1.CreatePollRequest{Question: "Friday?", Options: []string{"yes", "no"}}).Id
			}},
		{name: "a poll's close", channel: true, prepare: newPoll,
			post: func(fixture *systemRows, author context.Context, poll *chatv1.Message, _ string) string {
				before := fixture.lastRow()
				if _, err := fixture.svc.ClosePoll(author, connect.NewRequest(&chatv1.ClosePollRequest{MessageId: poll.Id})); err != nil {
					fixture.t.Fatal(err)
				}
				return fixture.rowAfter(before)
			}},
		{name: "an event", channel: true, prepare: none,
			post: func(fixture *systemRows, author context.Context, _ *chatv1.Message, _ string) string {
				return fixture.event(author, &chatv1.CreateEventRequest{}).Id
			}},
		{name: "an event's change", channel: true, prepare: newEvent,
			post: func(fixture *systemRows, author context.Context, card *chatv1.Message, _ string) string {
				edit := editOf(card)
				edit.StartsAt = timestamppb.New(startOf(card).Add(time.Hour))
				before := fixture.lastRow()
				if _, err := fixture.svc.UpdateEvent(author, connect.NewRequest(edit)); err != nil {
					fixture.t.Fatal(err)
				}
				return fixture.rowAfter(before)
			}},
		{name: "an event's cancel", channel: true, prepare: newEvent,
			post: func(fixture *systemRows, author context.Context, card *chatv1.Message, _ string) string {
				before := fixture.lastRow()
				if _, err := fixture.svc.CancelEvent(author, connect.NewRequest(&chatv1.CancelEventRequest{MessageId: card.Id})); err != nil {
					fixture.t.Fatal(err)
				}
				return fixture.rowAfter(before)
			}},
	}
}

// lastRow is the newest row in the fixture's channel, "" with none.
func (fixture *systemRows) lastRow() string {
	fixture.t.Helper()
	var id string
	err := fixture.pool.QueryRow(context.Background(),
		`SELECT id::text FROM messages WHERE channel_id = $1 ORDER BY id DESC LIMIT 1`, fixture.channel.ID).Scan(&id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		fixture.t.Fatal(err)
	}
	return id
}

// rowAfter is the one row posted in the fixture's channel after before.
func (fixture *systemRows) rowAfter(before string) string {
	fixture.t.Helper()
	if got := fixture.lastRow(); got != before {
		return got
	}
	fixture.t.Fatal("nothing was posted")
	return ""
}

// markers are a person's channel marker in the fixture's channel and
// their marker in a thread, "" for none.
func (fixture *systemRows) markers(person context.Context, rootID string) (channel, thread string) {
	fixture.t.Helper()
	ctx := context.Background()
	userID := authctx.UserID(person)
	if err := fixture.pool.QueryRow(ctx, `SELECT last_read_message_id::text FROM channel_reads WHERE user_id = $1 AND channel_id = $2`,
		userID, fixture.channel.ID).Scan(&channel); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		fixture.t.Fatal(err)
	}
	if rootID == "" {
		return channel, ""
	}
	if err := fixture.pool.QueryRow(ctx, `SELECT last_read_message_id::text FROM thread_reads WHERE user_id = $1 AND root_message_id = $2`,
		userID, rootID).Scan(&thread); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		fixture.t.Fatal(err)
	}
	return channel, thread
}

// unreadFor is how many of a person's activity items are unread.
func (fixture *systemRows) unreadFor(person context.Context) int {
	fixture.t.Helper()
	var count int
	if err := fixture.pool.QueryRow(context.Background(),
		`SELECT count(*) FROM activity_items WHERE user_id = $1 AND read_at IS NULL`, authctx.UserID(person)).Scan(&count); err != nil {
		fixture.t.Fatal(err)
	}
	return count
}

// alerts is a person's alert count on the fixture's channel.
func (fixture *systemRows) alerts(person context.Context) int32 {
	fixture.t.Helper()
	counts, err := fixture.svc.countAlerts(context.Background(), authctx.UserID(person), &fixture.spaceID)
	if err != nil {
		fixture.t.Fatal(err)
	}
	return counts.byChannel[fixture.channel.ID]
}

// personalToken is person acting through a personal token that holds every
// grant one can.
func personalToken(person context.Context) context.Context {
	id, _ := authctx.From(person)
	var grants []authctx.Action
	for _, action := range authctx.AllActions() {
		if action.GrantableTo(authctx.CredentialPersonalToken) {
			grants = append(grants, action)
		}
	}
	id.Kind = authctx.KindPerson
	id.Credential = authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: grants}
	return authctx.WithIdentity(context.Background(), id)
}

// personalEvents is what was published on a person's own topic, read
// until the post's MessageCreated: the kinds in order, and the markers the
// ChannelRead and ThreadRead events carried.
func personalEvents(t *testing.T, sub *events.Subscription, postID string) (kinds []string, channelMarker, threadMarker string) {
	t.Helper()
	for {
		select {
		case event := <-sub.Events():
			switch payload := event.Payload.(type) {
			case *realtimev1.ServerEvent_ChannelRead:
				kinds = append(kinds, "channel_read")
				channelMarker = payload.ChannelRead.LastReadMessageId
			case *realtimev1.ServerEvent_ThreadRead:
				kinds = append(kinds, "thread_read")
				threadMarker = payload.ThreadRead.LastReadMessageId
			case *realtimev1.ServerEvent_MessageCreated:
				if payload.MessageCreated.Id == postID {
					return append(kinds, "message_created"), channelMarker, threadMarker
				}
			}
		case <-time.After(2 * time.Second):
			t.Fatalf("no MessageCreated for %s; heard %v", postID, kinds)
		}
	}
}

// Every way of posting moves the author's markers when they post from the
// app, and reads the activity the markers pass, and tells their devices
// the marker before the message. Through a personal token, whatever it
// may do, nothing of theirs moves: a mention waiting for them stays
// unread and counted, and the post leaves the channel unread for them.
func TestOnlyASessionsPostReads(t *testing.T) {
	for _, session := range []bool{true, false} {
		for _, path := range postingPaths() {
			name := path.name + " through a personal token"
			if session {
				name = path.name + " from the app"
			}
			t.Run(name, func(t *testing.T) {
				fixture := newSystemRows(t)
				fixture.t = t
				bus := fixture.svc.bus.(*events.InProcBus)
				root := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "a thread"})
				fixture.send(fixture.ada, &chatv1.SendMessageRequest{Content: "joining", ThreadRootId: root.Id})
				prepared := path.prepare(fixture, root.Id)
				// Waiting for ada: a mention where the post's marker passes it.
				if path.thread && !path.channel {
					fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionToken(fixture, fixture.ada) + " in the thread", ThreadRootId: root.Id})
				} else {
					fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: mentionToken(fixture, fixture.ada) + " in the channel"})
				}
				channelBefore, threadBefore := fixture.markers(fixture.ada, root.Id)
				unreadBefore, alertsBefore := fixture.unreadFor(fixture.ada), fixture.alerts(fixture.ada)
				if alertsBefore == 0 {
					t.Fatal("the mention does not count before the post")
				}
				author := fixture.ada
				if !session {
					author = personalToken(fixture.ada)
				}
				sub := bus.Subscribe(events.UserTopic(authctx.UserID(fixture.ada)), events.SpaceTopic(fixture.spaceID))
				defer sub.Close()
				postID := path.post(fixture, author, prepared, root.Id)
				kinds, channelEvent, threadEvent := personalEvents(t, sub, postID)
				channelAfter, threadAfter := fixture.markers(fixture.ada, root.Id)

				if !session {
					if channelAfter != channelBefore || threadAfter != threadBefore {
						t.Errorf("markers moved: channel %q → %q, thread %q → %q", channelBefore, channelAfter, threadBefore, threadAfter)
					}
					if len(kinds) != 1 {
						t.Errorf("events on ada's topic = %v, want the message alone", kinds)
					}
					if got := fixture.unreadFor(fixture.ada); got < unreadBefore {
						t.Errorf("unread items %d → %d: the token read some", unreadBefore, got)
					}
					if got := fixture.alerts(fixture.ada); got != alertsBefore {
						t.Errorf("alert count %d → %d, want it as it was", alertsBefore, got)
					}
					return
				}
				want := []string{}
				if path.channel {
					want = append(want, "channel_read")
					if channelAfter != postID || channelEvent != postID {
						t.Errorf("channel marker %q (event %q), want the post %s", channelAfter, channelEvent, postID)
					}
				} else if channelAfter != channelBefore {
					t.Errorf("channel marker moved for a reply only its thread shows: %q → %q", channelBefore, channelAfter)
				}
				if path.thread {
					want = append(want, "thread_read")
					if threadAfter != postID || threadEvent != postID {
						t.Errorf("thread marker %q (event %q), want the post %s", threadAfter, threadEvent, postID)
					}
				}
				want = append(want, "message_created")
				if len(kinds) != len(want) {
					t.Errorf("events on ada's topic = %v, want %v", kinds, want)
				} else {
					for index := range want {
						if kinds[index] != want[index] {
							t.Errorf("events on ada's topic = %v, want %v", kinds, want)
							break
						}
					}
				}
				if got := fixture.alerts(fixture.ada); got != 0 {
					t.Errorf("alert count after the post = %d, want 0", got)
				}
				if got := fixture.unreadFor(fixture.ada); got >= unreadBefore {
					t.Errorf("unread items %d → %d, want the mention read", unreadBefore, got)
				}
			})
		}
	}
}

// mentionToken is a stored mention of person, as the composer writes one.
func mentionToken(fixture *systemRows, person context.Context) string {
	fixture.t.Helper()
	var username string
	if err := fixture.pool.QueryRow(context.Background(), `SELECT username FROM users WHERE id = $1`, authctx.UserID(person)).Scan(&username); err != nil {
		fixture.t.Fatal(err)
	}
	return "<@u:" + authctx.UserID(person) + ":" + username + ">"
}
