package chat

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	commonv1 "github.com/getstoop/stoop/gen/stoop/common/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// Events (docs/architecture/messaging.md → Events): creating one, reading
// its card, its previews, deleting it, the retention sweep, reports and
// search. Answering is in scheduled_event_responses_internal_test.go and
// listing in scheduled_event_list_internal_test.go.

func atAddress(address string) *chatv1.EventPlace {
	return &chatv1.EventPlace{Kind: &chatv1.EventPlace_Address{Address: address}}
}

func atLink(link string) *chatv1.EventPlace {
	return &chatv1.EventPlace{Kind: &chatv1.EventPlace_Link{Link: link}}
}

func inRoom(channelID string) *chatv1.EventPlace {
	return &chatv1.EventPlace{Kind: &chatv1.EventPlace_VoiceChannelId{VoiceChannelId: channelID}}
}

// publishedSoFar is what a subscription holds now, with no wait. Every
// events call, the start run included, publishes before it returns, so
// once the call is back this is all of it; everyEvent's wait for
// stragglers would only add its 300ms to each look.
func publishedSoFar(sub *events.Subscription) []*realtimev1.ServerEvent {
	var got []*realtimev1.ServerEvent
	for {
		select {
		case event := <-sub.Events():
			got = append(got, event)
		default:
			return got
		}
	}
}

// rowsSoFar is heardRows over publishedSoFar.
func rowsSoFar(sub *events.Subscription) []rowEvent {
	return rowEvents(publishedSoFar(sub))
}

// createEvent asks for an event, filling what the request leaves out: the
// fixture's channel, "Movie night", two hours from now, at an address.
func (f *systemRows) createEvent(author context.Context, req *chatv1.CreateEventRequest) (*chatv1.Message, error) {
	if req.ChannelId == "" {
		req.ChannelId = f.channel.ID
	}
	if req.Title == "" {
		req.Title = "Movie night"
	}
	if req.StartsAt == nil {
		req.StartsAt = timestamppb.New(time.Now().Add(2 * time.Hour))
	}
	if req.Place == nil {
		req.Place = atAddress("12 Porch Lane")
	}
	res, err := f.svc.CreateEvent(author, connect.NewRequest(req))
	if err != nil {
		return nil, err
	}
	return res.Msg.Message, nil
}

// event is createEvent that must succeed.
func (f *systemRows) event(author context.Context, req *chatv1.CreateEventRequest) *chatv1.Message {
	f.t.Helper()
	card, err := f.createEvent(author, req)
	if err != nil {
		f.t.Fatal(err)
	}
	return card
}

// voiceRoom is a voice channel ada makes in the fixture's space.
func (f *systemRows) voiceRoom(name string, private bool) string {
	f.t.Helper()
	created, err := f.svc.CreateChannel(f.ada, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: f.spaceID, Name: name, Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE, Private: private,
	}))
	if err != nil {
		f.t.Fatal(err)
	}
	return created.Msg.Channel.Id
}

// stranger is someone with an account and no place in the fixture's space.
func (f *systemRows) stranger(name string) context.Context {
	f.t.Helper()
	return authctx.WithIdentity(context.Background(),
		authctx.Identity{UserID: dbtest.NewUser(f.t, f.pool, name, "member"), Role: authctx.RoleMember})
}

// eventRows is how many scheduled_events rows and answers a card has.
func (f *systemRows) eventRows(cardID string) (events, responses int) {
	f.t.Helper()
	if err := f.pool.QueryRow(context.Background(),
		`SELECT (SELECT count(*) FROM scheduled_events WHERE message_id = $1),
		        (SELECT count(*) FROM scheduled_event_responses WHERE message_id = $1)`, cardID).Scan(&events, &responses); err != nil {
		f.t.Fatal(err)
	}
	return events, responses
}

// setEvent changes a card's scheduled_events row behind the service's
// back: assignment is SQL over its columns.
func (f *systemRows) setEvent(cardID, assignment string, args ...any) {
	f.t.Helper()
	tag, err := f.pool.Exec(context.Background(),
		`UPDATE scheduled_events SET `+assignment+` WHERE message_id = $1`, append([]any{cardID}, args...)...)
	if err != nil || tag.RowsAffected() != 1 {
		f.t.Fatalf("set event %s: %d rows, %v", assignment, tag.RowsAffected(), err)
	}
}

// answers is a card's two lists, as "going:ada,bea cant:cat".
func answers(card *chatv1.Message) string {
	names := func(people []*chatv1.MessageAuthor) string {
		out := make([]string, len(people))
		for index, person := range people {
			out[index] = person.Username
		}
		return strings.Join(out, ",")
	}
	event := card.GetEvent().GetScheduledEvent()
	return fmt.Sprintf("going:%s cant:%s", names(event.GetGoing()), names(event.GetNotGoing()))
}

// fieldOf is the field a refusal names, or "" when it names none.
func fieldOf(err error) string {
	var cerr *connect.Error
	if !errors.As(err, &cerr) {
		return ""
	}
	for _, detail := range cerr.Details() {
		if value, _ := detail.Value(); value != nil {
			if violation, ok := value.(*commonv1.FieldViolation); ok {
				return violation.Field
			}
		}
	}
	return ""
}

// An event in a channel is one row by its creator: the title in content,
// nothing in data, not quiet, and the rest in scheduled_events. It is
// published as it is listed, becomes the channel's last message, is
// unread for everyone but its creator, and its creator is going.
func TestCreateEvent(t *testing.T) {
	fixture := newSystemRows(t)
	for _, reader := range []context.Context{fixture.ada, fixture.bea, fixture.cat} {
		fixture.markRead(reader, fixture.channel.ID)
	}
	space := fixture.subscribeSpace()
	starts := time.Now().Add(26 * time.Hour)
	ends := starts.Add(90 * time.Minute)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{
		Title: "  Movie *night*  ", Details: " Bring snacks.\r\nDoors at seven. ",
		StartsAt: timestamppb.New(starts), EndsAt: timestamppb.New(ends), Place: atAddress(" 12 Porch Lane "),
	})

	event := card.GetEvent().GetScheduledEvent()
	if event == nil || card.Content != "Movie *night*" || card.Quiet || card.Author.Username != "cat" {
		t.Fatalf("the card = %v, want cat's event with its title in content", card)
	}
	if event.Title != "Movie *night*" || event.Details != "Bring snacks.\nDoors at seven." || event.GetPlace().GetAddress() != "12 Porch Lane" {
		t.Errorf("the event = %v, want the title, details and address trimmed", event)
	}
	if !event.StartsAt.AsTime().Equal(starts.UTC().Truncate(time.Minute)) || !event.EndsAt.AsTime().Equal(ends.UTC().Truncate(time.Minute)) {
		t.Errorf("starts %v, ends %v; want %v and %v on the whole minute", event.StartsAt.AsTime(), event.EndsAt.AsTime(), starts, ends)
	}
	if event.CancelledAt != nil || event.CancelledBy != nil || event.Revision != 0 {
		t.Errorf("a new event = %v, want it not cancelled at revision 0", event)
	}
	if got := answers(card); got != "going:cat cant:" {
		t.Errorf("a new event's answers = %q, want its creator going", got)
	}

	var kind int16
	var data string
	if err := fixture.pool.QueryRow(context.Background(), `SELECT kind, data::text FROM messages WHERE id = $1`, card.Id).Scan(&kind, &data); err != nil {
		t.Fatal(err)
	}
	if kind != kindScheduledEvent || data != "{}" {
		t.Errorf("the row is kind %d with data %s, want kind %d and nothing in data", kind, data, kindScheduledEvent)
	}
	heard := rowsSoFar(space)
	if len(heard) != 1 || heard[0].kind != "message_created" || !proto.Equal(heard[0].message, card) {
		t.Errorf("published %v, want the card once as answered", heard)
	}
	if loaded := fixture.load(card.Id); !proto.Equal(loaded, card) {
		t.Errorf("a fresh read = %v, want %v", loaded, card)
	}
	if listed := fixture.listed(fixture.bea); len(listed) != 1 || !proto.Equal(listed[0], card) {
		t.Errorf("listed %v, want the card as answered", listed)
	}
	if state := fixture.state(fixture.bea); state.unread != 1 || state.lastMessageID != card.Id || state.channelAlerts != 0 {
		t.Errorf("for someone else: %+v, want one unread, the card last and no alert", state)
	}
	if state := fixture.state(fixture.cat); state.unread != 0 {
		t.Errorf("for its creator: %d unread, want none", state.unread)
	}
	if items := fixture.activity(fixture.bea); len(items) != 0 {
		t.Errorf("an event alerted someone: %v", items)
	}
}

// Each kind of place is stored and read back as the one it is, and an
// event with no end has none.
func TestCreateEventAtEachKindOfPlace(t *testing.T) {
	fixture := newSystemRows(t)
	room := fixture.voiceRoom("lounge", false)
	for name, place := range map[string]*chatv1.EventPlace{
		"a voice room": inRoom(room),
		"an address":   atAddress("The park, by the big oak"),
		"a link":       atLink("https://example.com/watch?v=1"),
	} {
		card := fixture.event(fixture.bea, &chatv1.CreateEventRequest{Place: place})
		event := card.GetEvent().GetScheduledEvent()
		if !proto.Equal(event.GetPlace(), place) || event.EndsAt != nil {
			t.Errorf("%s: read back %v with end %v, want the place as sent and no end", name, event.GetPlace(), event.EndsAt)
		}
	}
	// A private channel's event may use a private room its creator is in.
	backRoom := fixture.voiceRoom("back-room-voice", true)
	private := fixture.privateChannel("planning")
	if _, err := fixture.createEvent(fixture.ada, &chatv1.CreateEventRequest{ChannelId: private, Place: inRoom(backRoom)}); err != nil {
		t.Errorf("a private channel's event in a private room: %v", err)
	}
}

// What CreateEvent refuses, each with the field it is about.
func TestCreateEventRefusals(t *testing.T) {
	fixture := newSystemRows(t)
	now := time.Now()
	long := func(count int) string { return strings.Repeat("x", count) }
	room := fixture.voiceRoom("lounge", false)
	privateRoom := fixture.voiceRoom("back-room-voice", true)
	elsewhere, err := fixture.svc.CreateSpace(fixture.ada, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Garage"}))
	if err != nil {
		t.Fatal(err)
	}
	otherRoom, err := fixture.svc.CreateChannel(fixture.ada, connect.NewRequest(&chatv1.CreateChannelRequest{
		SpaceId: elsewhere.Msg.Space.Id, Name: "garage-voice", Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE,
	}))
	if err != nil {
		t.Fatal(err)
	}
	conversation := fixture.conversation(fixture.ada, fixture.bea)
	announcements := fixture.textChannel("announcements")
	admins := chatv1.ChannelPostPolicy_CHANNEL_POST_POLICY_ADMINS
	if err := fixture.update(fixture.ada, &chatv1.UpdateChannelRequest{ChannelId: announcements, PostPolicy: &admins}); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name   string
		author context.Context
		req    *chatv1.CreateEventRequest
		code   connect.Code
		field  string
	}{
		{"a direct message", fixture.ada, &chatv1.CreateEventRequest{ChannelId: conversation.ID}, connect.CodeFailedPrecondition, ""},
		{"a voice channel", fixture.ada, &chatv1.CreateEventRequest{ChannelId: room}, connect.CodeFailedPrecondition, ""},
		{"an announcement channel, by a member", fixture.bea, &chatv1.CreateEventRequest{ChannelId: announcements}, connect.CodePermissionDenied, ""},
		{"a start in the past", fixture.ada, &chatv1.CreateEventRequest{StartsAt: timestamppb.New(now.Add(-time.Minute))}, connect.CodeInvalidArgument, "starts_at"},
		{"a start this minute", fixture.ada, &chatv1.CreateEventRequest{StartsAt: timestamppb.New(now)}, connect.CodeInvalidArgument, "starts_at"},
		{"a start over a year ahead", fixture.ada, &chatv1.CreateEventRequest{StartsAt: timestamppb.New(now.AddDate(1, 0, 2))}, connect.CodeInvalidArgument, "starts_at"},
		{"a start that is no date", fixture.ada, &chatv1.CreateEventRequest{StartsAt: &timestamppb.Timestamp{Seconds: 1, Nanos: -1}}, connect.CodeInvalidArgument, "starts_at"},
		{"an end before the start", fixture.ada, &chatv1.CreateEventRequest{
			StartsAt: timestamppb.New(now.Add(2 * time.Hour)), EndsAt: timestamppb.New(now.Add(time.Hour)),
		}, connect.CodeInvalidArgument, "ends_at"},
		{"an end on the start's minute", fixture.ada, &chatv1.CreateEventRequest{
			StartsAt: timestamppb.New(now.Add(2 * time.Hour)), EndsAt: timestamppb.New(now.Add(2 * time.Hour)),
		}, connect.CodeInvalidArgument, "ends_at"},
		{"an end over 7 days after the start", fixture.ada, &chatv1.CreateEventRequest{
			StartsAt: timestamppb.New(now.Add(2 * time.Hour)), EndsAt: timestamppb.New(now.Add(2*time.Hour + maxEventLength + time.Minute)),
		}, connect.CodeInvalidArgument, "ends_at"},
		{"a blank title", fixture.ada, &chatv1.CreateEventRequest{Title: " \u200b "}, connect.CodeInvalidArgument, "title"},
		{"a title over the limit", fixture.ada, &chatv1.CreateEventRequest{Title: long(maxEventTitleLen + 1)}, connect.CodeInvalidArgument, "title"},
		{"a title on two lines", fixture.ada, &chatv1.CreateEventRequest{Title: "Movie\nnight"}, connect.CodeInvalidArgument, "title"},
		{"details over the limit", fixture.ada, &chatv1.CreateEventRequest{Details: long(maxEventDetailsLen + 1)}, connect.CodeInvalidArgument, "details"},
		{"no kind of place", fixture.ada, &chatv1.CreateEventRequest{Place: &chatv1.EventPlace{}}, connect.CodeInvalidArgument, "place"},
		{"an empty address", fixture.ada, &chatv1.CreateEventRequest{Place: atAddress("  ")}, connect.CodeInvalidArgument, "place.address"},
		{"an address over the limit", fixture.ada, &chatv1.CreateEventRequest{Place: atAddress(long(maxEventAddressLen + 1))}, connect.CodeInvalidArgument, "place.address"},
		{"a link over the limit", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("https://example.com/" + long(maxEventLinkLen))}, connect.CodeInvalidArgument, "place.link"},
		{"a link with no scheme", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("example.com/watch")}, connect.CodeInvalidArgument, "place.link"},
		{"a link of another scheme", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("ftp://example.com/watch")}, connect.CodeInvalidArgument, "place.link"},
		{"a script link", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("javascript:alert(1)")}, connect.CodeInvalidArgument, "place.link"},
		{"a link with no host", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("https://")}, connect.CodeInvalidArgument, "place.link"},
		{"a link with a space", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("https://example.com/a b")}, connect.CodeInvalidArgument, "place.link"},
		{"a link with a zero-width space", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("https://exam\u200bple.com/watch")}, connect.CodeInvalidArgument, "place.link"},
		{"a link with a direction override", fixture.ada, &chatv1.CreateEventRequest{Place: atLink("https://example.com/\u202egpj.exe")}, connect.CodeInvalidArgument, "place.link"},
		{"a room that is no id", fixture.ada, &chatv1.CreateEventRequest{Place: inRoom("lounge")}, connect.CodeInvalidArgument, "place.voice_channel_id"},
		{"a room that is a text channel", fixture.ada, &chatv1.CreateEventRequest{Place: inRoom(announcements)}, connect.CodeInvalidArgument, "place.voice_channel_id"},
		{"a room in another space", fixture.ada, &chatv1.CreateEventRequest{Place: inRoom(otherRoom.Msg.Channel.Id)}, connect.CodeInvalidArgument, "place.voice_channel_id"},
		{"a room in a space the creator is not in", fixture.bea, &chatv1.CreateEventRequest{Place: inRoom(otherRoom.Msg.Channel.Id)}, connect.CodePermissionDenied, "place.voice_channel_id"},
		{"a private room on a public channel's event", fixture.ada, &chatv1.CreateEventRequest{Place: inRoom(privateRoom)}, connect.CodeInvalidArgument, "place.voice_channel_id"},
		{"a private room the creator is not in", fixture.bea, &chatv1.CreateEventRequest{Place: inRoom(privateRoom)}, connect.CodeNotFound, "place.voice_channel_id"},
	}
	for _, refused := range cases {
		_, err := fixture.createEvent(refused.author, refused.req)
		if connect.CodeOf(err) != refused.code || fieldOf(err) != refused.field {
			t.Errorf("%s: err = %v naming %q, want %v naming %q", refused.name, err, fieldOf(err), refused.code, refused.field)
		}
	}
	// A request with no place at all is refused before the helper fills one.
	_, err = fixture.svc.CreateEvent(fixture.ada, connect.NewRequest(&chatv1.CreateEventRequest{
		ChannelId: fixture.channel.ID, Title: "Movie night", StartsAt: timestamppb.New(now.Add(time.Hour)),
	}))
	if connect.CodeOf(err) != connect.CodeInvalidArgument || fieldOf(err) != "place" {
		t.Errorf("no place: err = %v naming %q, want InvalidArgument naming place", err, fieldOf(err))
	}
	if listed := fixture.listed(fixture.ada); len(listed) != 0 {
		t.Errorf("refused events left %d rows in the channel", len(listed))
	}
	var stored int
	if err := fixture.pool.QueryRow(context.Background(), `SELECT count(*) FROM scheduled_events`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != 0 {
		t.Errorf("refused events left %d event rows", stored)
	}
	// The limits themselves are allowed.
	if _, err := fixture.createEvent(fixture.ada, &chatv1.CreateEventRequest{
		Title: long(maxEventTitleLen), Details: long(maxEventDetailsLen), Place: atAddress(long(maxEventAddressLen)),
		StartsAt: timestamppb.New(now.Add(2 * time.Hour)), EndsAt: timestamppb.New(now.Add(2*time.Hour + maxEventLength)),
	}); err != nil {
		t.Errorf("an event at every limit: %v", err)
	}
}

// A channel holds 50 events that have not ended. One that has ended, was
// cancelled or was deleted makes room.
func TestUpcomingEventsCap(t *testing.T) {
	fixture := newSystemRows(t)
	var cards []*chatv1.Message
	for range maxUpcomingEvents {
		cards = append(cards, fixture.event(fixture.ada, &chatv1.CreateEventRequest{}))
	}
	refused := func(step string) {
		t.Helper()
		if _, err := fixture.createEvent(fixture.bea, &chatv1.CreateEventRequest{}); connect.CodeOf(err) != connect.CodeResourceExhausted {
			t.Fatalf("%s: err = %v, want ResourceExhausted", step, err)
		}
	}
	refused("a 51st event")
	// Another channel has its own room.
	fixture.event(fixture.bea, &chatv1.CreateEventRequest{ChannelId: fixture.textChannel("garden")})

	fixture.setEvent(cards[0].Id, `starts_at = now() - interval '2 hours'`)
	fixture.event(fixture.bea, &chatv1.CreateEventRequest{})
	refused("after an ended event made room for one")
	fixture.setEvent(cards[1].Id, `cancelled_at = now()`)
	fixture.event(fixture.bea, &chatv1.CreateEventRequest{})
	refused("after a cancelled event made room for one")
	if err := fixture.remove(fixture.ada, cards[2].Id); err != nil {
		t.Fatal(err)
	}
	fixture.event(fixture.bea, &chatv1.CreateEventRequest{})
	refused("after a deleted event made room for one")
}

// The registry's flags for the three kinds, and how their content is read.
func TestEventKindFlags(t *testing.T) {
	for kind, want := range map[int16]systemKind{
		kindScheduledEvent: {pinnable: true, authorDeletes: true},
		kindEventStarted:   {},
		kindEventChanged:   {},
	} {
		registered := systemKinds[kind]
		if registered.quiet != want.quiet || registered.pinnable != want.pinnable || registered.authorDeletes != want.authorDeletes {
			t.Errorf("kind %d: quiet %v pinnable %v authorDeletes %v, want %v %v %v", kind,
				registered.quiet, registered.pinnable, registered.authorDeletes, want.quiet, want.pinnable, want.authorDeletes)
		}
		if !typedAsIs(kind) || holdsTokens(kind) {
			t.Errorf("kind %d: typedAsIs %v holdsTokens %v, want a title shown as typed that holds no tokens", kind, typedAsIs(kind), holdsTokens(kind))
		}
	}
}

// Wherever a row is one line, a card reads "Event: " and its title as
// typed, a start line "Event starting: ", and a change line "Event
// changed: " or, when its data records a cancel, "Event cancelled: ".
func TestEventPreviews(t *testing.T) {
	fixture := newSystemRows(t)
	title := typedQuestion(fixture.bea)
	for name, got := range map[string][2]string{
		"a card":                      {previewOf(kindScheduledEvent, []byte(`{}`), title, "notes.txt"), "Event: " + title},
		"a start line":                {previewOf(kindEventStarted, []byte(`{"title":"x"}`), title, ""), "Event starting: " + title},
		"a change line":               {previewOf(kindEventChanged, []byte(`{"time_changed":true}`), title, ""), "Event changed: " + title},
		"a cancel line":               {previewOf(kindEventChanged, []byte(`{"cancelled":true}`), title, ""), "Event cancelled: " + title},
		"a change line with no data":  {previewOf(kindEventChanged, nil, title, ""), "Event changed: " + title},
		"a change line with bad data": {previewOf(kindEventChanged, []byte(`{`), title, ""), "Event changed: " + title},
	} {
		if got[0] != got[1] {
			t.Errorf("%s previews as %q, want %q", name, got[0], got[1])
		}
	}

	// A pinned card's pin row excerpts it by its title.
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: title})
	if err := fixture.setPinned(fixture.ada, card.Id, true); err != nil {
		t.Fatalf("pinning a card: %v", err)
	}
	listed := fixture.listed(fixture.bea)
	if len(listed) != 2 || !listed[0].Pinned || listed[1].Reference.GetPreview() != "Event: "+title {
		t.Errorf("listed %v, want the pinned card and a pin row excerpting it by title", listed)
	}
}

// A cancel line's mention item previews as a cancel: the feed and push
// read the row's data beside its kind.
func TestCancelLinePreviewsInActivity(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Movie night"})
	line := fixture.record(fixture.cat, fixture.channel, eventChanged{EventID: card.Id, Title: "Movie night", Cancelled: true})
	authors, err := fixture.svc.resolveAuthors(context.Background(), []string{authctx.UserID(fixture.cat)})
	if err != nil {
		t.Fatal(err)
	}
	about := alert{kind: "mention", msg: line, spaceID: &fixture.spaceID, author: authors[authctx.UserID(fixture.cat)]}
	if err := fixture.svc.recordMentions(context.Background(), about, []string{authctx.UserID(fixture.bea)}); err != nil {
		t.Fatal(err)
	}
	items := fixture.activity(fixture.bea)
	if len(items) != 1 || items[0].Preview != "Event cancelled: Movie night" {
		t.Errorf("the feed = %v, want one item previewing the cancel", items)
	}
}

// The start line and the change line are snapshots that refer to the
// card, and are refused about anything else.
func TestEventLines(t *testing.T) {
	fixture := newSystemRows(t)
	room := fixture.voiceRoom("lounge", false)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Movie night", Place: inRoom(room)})
	starts := time.Now().Add(48 * time.Hour).UTC().Truncate(time.Minute)

	started := fixture.load(fixture.record(fixture.cat, fixture.channel,
		eventStarted{EventID: card.Id, Title: "Movie night", Place: eventPlace{VoiceChannelID: room}, StartsAt: &starts}).ID)
	if event := started.GetEvent().GetEventStarted(); event.GetTitle() != "Movie night" || event.GetPlace().GetVoiceChannelId() != room ||
		!event.GetStartsAt().AsTime().Equal(starts) || event.EndsAt != nil ||
		started.Content != "Movie night" || started.Quiet || started.Reference.GetMessageId() != card.Id ||
		started.Reference.GetPreview() != "Event: Movie night" {
		t.Errorf("the start line = %v, want the title, the room and the card it is about", started)
	}
	changed := fixture.load(fixture.record(fixture.cat, fixture.channel, eventChanged{
		EventID: card.Id, Title: "Movie night", TimeChanged: true, PlaceChanged: true,
		StartsAt: &starts, Place: eventPlace{Link: "https://example.com/watch"},
	}).ID)
	event := changed.GetEvent().GetEventChanged()
	if event.GetTitle() != "Movie night" || event.Cancelled || !event.TimeChanged || !event.PlaceChanged ||
		!event.StartsAt.AsTime().Equal(starts) || event.EndsAt != nil || event.GetPlace().GetLink() != "https://example.com/watch" ||
		changed.Reference.GetMessageId() != card.Id {
		t.Errorf("the change line = %v, want what changed and the card it is about", changed)
	}

	plain := fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "hello"})
	for name, line := range map[string]systemEvent{
		"a start line about a message": eventStarted{EventID: plain.Id, Title: "x"},
		"a change line about no card":  eventChanged{Title: "x"},
	} {
		err := fixture.svc.inTx(context.Background(), func(qtx *dbgen.Queries) error {
			if _, err := qtx.LockChannel(context.Background(), fixture.channel.ID); err != nil {
				return err
			}
			_, err := recordEvent(context.Background(), qtx, fixture.channel, authctx.UserID(fixture.cat), line)
			return err
		})
		if err == nil {
			t.Errorf("%s was recorded", name)
		}
	}
}

// A card takes what a poll takes, a pin and a delete, and refuses the
// rest by saying it is an event.
func TestEventCardGuards(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.ada, &chatv1.CreateEventRequest{})
	for write, err := range fixture.guardedWrites(fixture.ada, card.Id) {
		if write == "pin" {
			if err != nil {
				t.Errorf("pinning a card: %v", err)
			}
			continue
		}
		if connect.CodeOf(err) != connect.CodeFailedPrecondition || !errors.Is(err, errEventRow) {
			t.Errorf("%s: err = %v, want the event refusal", write, err)
		}
	}
}

// Deleting a card takes the event, its answers, its pin and the lines
// about it, and tells the channel of each row that went. Its creator
// deletes it once it is cancelled (scheduled_event_cancel_internal_test.go).
func TestDeletingAnEventCard(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	if _, err := fixture.respond(fixture.bea, card.Id, chatv1.EventResponse_EVENT_RESPONSE_NOT_GOING); err != nil {
		t.Fatal(err)
	}
	started := fixture.record(fixture.cat, fixture.channel, eventStarted{EventID: card.Id, Title: "Movie night"})
	changed := fixture.record(fixture.cat, fixture.channel, eventChanged{EventID: card.Id, Title: "Movie night", Cancelled: true})
	if events, responses := fixture.eventRows(card.Id); events != 1 || responses != 2 {
		t.Fatalf("before the delete: %d event rows and %d answers, want 1 and 2", events, responses)
	}

	if err := fixture.remove(fixture.bea, card.Id); connect.CodeOf(err) != connect.CodePermissionDenied {
		t.Errorf("another member deleting a card: err = %v, want PermissionDenied", err)
	}
	fixture.setEvent(card.Id, "cancelled_at = now()")
	space := fixture.subscribeSpace()
	if err := fixture.remove(fixture.cat, card.Id); err != nil {
		t.Fatalf("its creator deleting a cancelled card: %v", err)
	}
	if events, responses := fixture.eventRows(card.Id); events != 0 || responses != 0 {
		t.Errorf("after the delete: %d event rows and %d answers, want none", events, responses)
	}
	if left := fixture.liveRowsAbout(card.Id); len(left) != 0 {
		t.Errorf("rows about a deleted card are still live: %v", left)
	}
	var heard []string
	for _, row := range rowsSoFar(space) {
		heard = append(heard, row.kind+" "+row.id)
	}
	want := []string{"message_deleted " + card.Id, "message_deleted " + started.ID, "message_deleted " + changed.ID}
	if fmt.Sprint(heard) != fmt.Sprint(want) {
		t.Errorf("published %v, want %v", heard, want)
	}
	if listed := fixture.listed(fixture.bea); len(listed) != 0 {
		t.Errorf("the channel still lists %v", messageIDs(listed))
	}
	if _, err := fixture.respond(fixture.bea, card.Id, chatv1.EventResponse_EVENT_RESPONSE_GOING); connect.CodeOf(err) != connect.CodeNotFound {
		t.Errorf("answering a deleted card: err = %v, want NotFound, as any tombstone", err)
	}

	// A moderator deletes someone else's.
	other := fixture.event(fixture.cat, &chatv1.CreateEventRequest{})
	if err := fixture.remove(fixture.ada, other.Id); err != nil {
		t.Errorf("the owner deleting a member's card: %v", err)
	}
}

// The retention sweep leaves the card of an event that has not ended,
// however old the card, and takes it once the event is over.
func TestRetentionKeepsAnUnfinishedEvent(t *testing.T) {
	fixture := newSystemRows(t)
	fixture.svc.UseInstancePolicy(fixedRetention(30))
	now := time.Now()
	fixture.send(fixture.bea, &chatv1.SendMessageRequest{Content: "old news"})
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{StartsAt: timestamppb.New(now.AddDate(0, 0, 60))})
	withEnd := fixture.event(fixture.cat, &chatv1.CreateEventRequest{
		StartsAt: timestamppb.New(now.AddDate(0, 0, 35)), EndsAt: timestamppb.New(now.AddDate(0, 0, 41)),
	})

	// Forty days on, all three rows are past the period.
	later := now.AddDate(0, 0, 40)
	if count, err := fixture.svc.CountExpiredMessages(context.Background(), later, 30); err != nil || count != 1 {
		t.Errorf("counted %d, %v; want the message alone", count, err)
	}
	if removed, err := fixture.svc.SweepMessages(context.Background(), later); err != nil || removed != 1 {
		t.Fatalf("sweep = %d, %v; want the message alone", removed, err)
	}
	if listed := fixture.listed(fixture.bea); fmt.Sprint(messageIDs(listed)) != fmt.Sprint([]string{card.Id, withEnd.Id}) {
		t.Errorf("after the sweep the channel lists %v, want both cards", messageIDs(listed))
	}

	// An hour after the first one's start, and past the second one's end.
	over := now.AddDate(0, 0, 60).Add(time.Hour + time.Minute)
	if count, err := fixture.svc.CountExpiredMessages(context.Background(), over, 30); err != nil || count != 2 {
		t.Errorf("counted %d, %v; want both cards once their events are over", count, err)
	}
	if removed, err := fixture.svc.SweepMessages(context.Background(), over); err != nil || removed != 2 {
		t.Fatalf("sweep = %d, %v; want both cards", removed, err)
	}
	if events, _ := fixture.eventRows(card.Id); events != 0 {
		t.Errorf("a swept card left its event row")
	}
}

// A card is reported like a message, and the case's copy holds the title
// and the details. A line about an event is not reportable.
func TestReportingAnEventCard(t *testing.T) {
	fixture := newSystemRows(t)
	report := func(messageID string) error {
		_, err := fixture.svc.ReportMessage(fixture.bea, connect.NewRequest(&chatv1.ReportMessageRequest{
			MessageId: messageID, Reason: chatv1.ReportReason_REPORT_REASON_SPAM,
		}))
		return err
	}
	cases := func() []*chatv1.MessageReport {
		t.Helper()
		listed, err := fixture.svc.ListMessageReports(fixture.ada, connect.NewRequest(&chatv1.ListMessageReportsRequest{SpaceId: fixture.spaceID}))
		if err != nil {
			t.Fatal(err)
		}
		return listed.Msg.Reports
	}
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Movie night", Details: "Bring snacks.\nDoors at seven."})
	bare := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Quiz"})
	line := fixture.record(fixture.cat, fixture.channel, eventStarted{EventID: card.Id, Title: "Movie night"})
	if err := report(line.ID); connect.CodeOf(err) != connect.CodeFailedPrecondition {
		t.Errorf("reporting a start line: err = %v, want FailedPrecondition", err)
	}
	for _, id := range []string{card.Id, bare.Id} {
		if err := report(id); err != nil {
			t.Fatalf("reporting a card: %v", err)
		}
	}
	listed := cases()
	if len(listed) != 2 {
		t.Fatalf("%d cases, want one for each card", len(listed))
	}
	// Newest first.
	if listed[0].SnapshotText != "Quiz" || listed[1].SnapshotText != "Movie night\n\nBring snacks.\nDoors at seven." {
		t.Errorf("the copies = %q and %q, want each title with its details under it", listed[0].SnapshotText, listed[1].SnapshotText)
	}
	for _, reported := range listed {
		if reported.CurrentText != nil {
			t.Errorf("an unchanged card reads as changed: %q", *reported.CurrentText)
		}
	}
	// A card whose event row is missing is copied by its title alone.
	orphan := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Orphan", Details: "Lost."})
	if _, err := fixture.pool.Exec(context.Background(), `DELETE FROM scheduled_events WHERE message_id = $1`, orphan.Id); err != nil {
		t.Fatal(err)
	}
	if err := report(orphan.Id); err != nil {
		t.Errorf("reporting a card with no event row: %v", err)
	} else if copied := cases()[0].SnapshotText; copied != "Orphan" {
		t.Errorf("its copy = %q, want the title alone", copied)
	}
	// Changed details show beside the copy.
	fixture.setEvent(card.Id, `details = 'Doors at eight.'`)
	if now := cases()[2].CurrentText; now == nil || *now != "Movie night\n\nDoors at eight." {
		t.Errorf("a card whose details changed reads now as %v, want its title and new details", now)
	}
}

// Search finds a card by its title, with its answers, and nothing else of
// it: not its details, and not the lines about it, which repeat the title.
func TestSearchFindsAnEventByItsTitle(t *testing.T) {
	fixture := newSystemRows(t)
	card := fixture.event(fixture.cat, &chatv1.CreateEventRequest{Title: "Zanzibar board night", Details: "Bring a quokka."})
	fixture.record(fixture.cat, fixture.channel, eventStarted{EventID: card.Id, Title: "Zanzibar board night"})
	search := func(query string) []*chatv1.Message {
		t.Helper()
		found, err := fixture.svc.SearchMessages(fixture.bea, connect.NewRequest(&chatv1.SearchMessagesRequest{
			Scope: &chatv1.SearchMessagesRequest_SpaceId{SpaceId: fixture.spaceID}, Query: query,
		}))
		if err != nil {
			t.Fatalf("search %q: %v", query, err)
		}
		return found.Msg.Messages
	}
	found := search("zanzibar")
	if got := messageIDs(found); fmt.Sprint(got) != fmt.Sprint([]string{card.Id}) {
		t.Fatalf("search for the title = %v, want only the card %s", got, card.Id)
	}
	if got := answers(found[0]); got != "going:cat cant:" {
		t.Errorf("the hit's answers = %q, want its creator going", got)
	}
	if got := search("quokka"); len(got) != 0 {
		t.Errorf("search for the details = %v, want nothing", messageIDs(got))
	}
}
