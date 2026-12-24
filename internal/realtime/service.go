package realtime

import (
	"context"
	"log/slog"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
)

// SessionVerifier authenticates the WebSocket upgrade from the request
// headers (cookie or bearer token): who is calling, with what credential.
// Implemented by the auth module, wired in internal/app.
type SessionVerifier interface {
	VerifyRequest(ctx context.Context, h http.Header) (authctx.Identity, error)
}

// ChannelLookup is the gateway's port onto the chat module's channels,
// wired in internal/app.
type ChannelLookup interface {
	// VoiceChannelSpace resolves a voice channel to its space, and says
	// whether it is private; "" means unknown or not voice.
	VoiceChannelSpace(ctx context.Context, channelID string) (spaceID string, private bool, err error)
	// ChannelPeople says whether a channel has a people list, as a direct
	// message and a private channel do, and who is on it. Typing there is
	// relayed to them; a channel that is not listed is public.
	ChannelPeople(ctx context.Context, channelID string) (people []string, listed bool, err error)
}

// MembershipLister reports which spaces a user belongs to; implemented by
// the chat module, wired in internal/app.
type MembershipLister interface {
	ListSpaceIDs(ctx context.Context, userID string) ([]string, error)
}

// DoNotDisturbLookup reports whether a person is on do not disturb and when
// it ends; implemented by the auth module, wired in internal/app.
type DoNotDisturbLookup interface {
	DoNotDisturb(ctx context.Context, userID string) (on bool, until *time.Time, err error)
}

// VoiceRooms is the voice check's port onto the SFU's rooms; implemented
// by the voice module, wired in internal/app.
type VoiceRooms interface {
	// OccupiedRooms names the rooms anyone is in.
	OccupiedRooms(ctx context.Context) ([]string, error)
	// RoomParticipants lists who is in one room; none once it is gone.
	RoomParticipants(ctx context.Context, room string) ([]RoomParticipant, error)
	// RemoveParticipantOnce disconnects one person from one room.
	RemoveParticipantOnce(ctx context.Context, room, userID string) error
}

// RoomParticipant is someone the SFU has in a room, and what they publish.
type RoomParticipant struct {
	UserID                       string
	Muted, Camera, ScreenSharing bool
}

// VoiceAccess says who may be in a room; implemented over chat and auth,
// wired in internal/app.
type VoiceAccess interface {
	VoiceRoomAccess(ctx context.Context, room string, userIDs []string) (RoomAccess, error)
}

// RoomAccess is who may be in a room. A room that is not Ours is not one
// of this server's channels and is left alone; in one that is, only the
// Allowed may be.
type RoomAccess struct {
	Ours    bool
	SpaceID string
	Private bool
	Allowed []string
}

type Gateway struct {
	views          viewState
	bus            events.Bus
	verifier       SessionVerifier
	members        MembershipLister
	channels       ChannelLookup
	dnd            DoNotDisturbLookup
	originPatterns []string
	log            *slog.Logger
	presence       *presence
	sessions       *sessions
	voice          *voiceState
	connSeq        atomic.Uint64
	pingInterval   time.Duration
	lookupTimeout  time.Duration
	// How often a Ping event goes to an ordinary socket and to a mobile
	// app's.
	eventPingInterval       time.Duration
	mobileEventPingInterval time.Duration
	// The embedded web build's id, sent in Ready (SetWebBuild).
	webBuild string
}

// presenceGrace is how long someone stays online after their last
// connection closes, unless SetPresenceGrace says otherwise.
const presenceGrace = 30 * time.Second

func NewGateway(bus events.Bus, verifier SessionVerifier, members MembershipLister, channels ChannelLookup, originPatterns []string, log *slog.Logger) *Gateway {
	gateway := &Gateway{
		bus:            bus,
		verifier:       verifier,
		members:        members,
		channels:       channels,
		originPatterns: originPatterns,
		log:            log,
		presence:       newPresence(),
		sessions:       newSessions(),
		voice:          newVoiceState(),
		pingInterval:   pingInterval,
		lookupTimeout:  lookupTimeout,

		eventPingInterval:       eventPingInterval,
		mobileEventPingInterval: mobileEventPingInterval,
	}
	gateway.presence.grace = presenceGrace
	gateway.presence.settled = gateway.publishPresence
	return gateway
}

// SetPresenceGrace sets how long someone stays online after their last
// connection closes (STOOP_PRESENCE_GRACE); zero announces offline at once.
// Called before the gateway serves.
func (g *Gateway) SetPresenceGrace(grace time.Duration) { g.presence.grace = grace }

// SetWebBuild sets the web build id Ready carries (webui.BuildID), so a
// page loaded from an older server asks to be refreshed. Called before
// the gateway serves.
func (g *Gateway) SetWebBuild(id string) { g.webBuild = id }
