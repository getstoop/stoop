package voice

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// LiveKit's RoomService, over Twirp, signed with the tokens token.go
// mints. See docs/architecture/voice.md.

const (
	roomAdminTokenTTL  = 30 * time.Second
	roomRequestTimeout = 5 * time.Second
	// repeatMargin pads the wait for a join token to expire, against clock
	// skew between Stoop and the sidecar that validates it.
	repeatMargin = 15 * time.Second
	// maxRoomAnswer bounds what is read of a listing.
	maxRoomAnswer = 8 << 20
)

// httpBase parses a LiveKit URL for HTTP use; it may be written ws(s)://.
func httpBase(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, err
	}
	switch u.Scheme {
	case "ws":
		u.Scheme = "http"
	case "wss":
		u.Scheme = "https"
	}
	return u, nil
}

// rooms calls LiveKit's room management API.
type rooms struct {
	base              string
	apiKey, apiSecret string
	client            *http.Client
	now               func() time.Time
}

func newRooms(opts Options) (*rooms, error) {
	base, err := httpBase(opts.LiveKitURL)
	if err != nil {
		return nil, err
	}
	return &rooms{
		base:      strings.TrimSuffix(base.String(), "/"),
		apiKey:    opts.LiveKitAPIKey,
		apiSecret: opts.LiveKitAPISecret,
		client:    &http.Client{Timeout: roomRequestTimeout},
		now:       time.Now,
	}, nil
}

// roomCall is one RoomService request, kept whole so it can be repeated.
type roomCall struct {
	method string
	grant  videoGrant
	body   map[string]string
	// reopened reports that the room is in use again, so the repeat must
	// not happen. Nil for a call that always repeats.
	reopened func(ctx context.Context) bool
}

// RemoveParticipant disconnects one user from a voice channel's room.
func (s *Service) RemoveParticipant(ctx context.Context, channelID, userID string) error {
	return s.do(ctx, removeCall(channelID, userID))
}

func removeCall(room, identity string) roomCall {
	return roomCall{
		method: "RemoveParticipant",
		grant:  videoGrant{Room: room, RoomAdmin: true},
		body:   map[string]string{"room": room, "identity": identity},
	}
}

// CloseRoom ends a voice channel's room, disconnecting everyone in it.
func (s *Service) CloseRoom(ctx context.Context, channelID string) error {
	return s.do(ctx, roomCall{
		method: "DeleteRoom",
		// DeleteRoom is gated on roomCreate, not roomAdmin.
		grant: videoGrant{Room: channelID, RoomCreate: true},
		body:  map[string]string{"room": channelID},
		reopened: func(ctx context.Context) bool {
			return s.roomInUse(ctx, channelID)
		},
	})
}

// roomInUse reports whether a channel is a voice channel people may be
// in. A space that turned voice off can turn it back on before a close
// repeats, and the room is then a new call's. A failed lookup reads as
// not in use, so the close still happens.
func (s *Service) roomInUse(ctx context.Context, channelID string) bool {
	if s.channels == nil {
		return false
	}
	inUse, err := s.channels.IsVoiceChannel(ctx, channelID)
	return err == nil && inUse
}

// do makes a room call now and once more after any token already handed
// out has expired. LiveKit has no revocation, so the second call is what
// actually ends the right to be there; see docs/architecture/voice.md.
func (s *Service) do(ctx context.Context, c roomCall) error {
	if s.rooms == nil {
		return nil
	}
	err := s.rooms.call(ctx, c, nil)
	s.repeatOnceTokensExpire(c)
	return err
}

func (s *Service) repeatOnceTokensExpire(c roomCall) {
	s.repeats.Add(1)
	go func() {
		defer s.repeats.Done()
		t := time.NewTimer(s.repeatDelay)
		defer t.Stop()
		select {
		case <-t.C:
		case <-s.closed:
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), roomRequestTimeout)
		defer cancel()
		if c.reopened != nil && c.reopened(ctx) {
			return
		}
		if err := s.rooms.call(ctx, c, nil); err != nil {
			s.log.Warn("could not repeat a livekit room call once tokens expired",
				"method", c.method, "room", c.body["room"], "err", err)
		}
	}()
}

// Close abandons repeats still waiting and lets those already running
// finish. A repeat that never fires costs at most one stale participant.
func (s *Service) Close() {
	s.closeOnce.Do(func() { close(s.closed) })
	s.repeats.Wait()
}

// call makes one room call, decoding the answer into out unless it is nil.
func (r *rooms) call(ctx context.Context, call roomCall, out any) error {
	token, err := mintToken(tokenParams{
		apiKey: r.apiKey, apiSecret: r.apiSecret,
		identity: "stoop-server", // unchecked on a server call; for the sidecar's logs
		grant:    call.grant, ttl: roomAdminTokenTTL, now: r.now(),
	})
	if err != nil {
		return fmt.Errorf("mint room token: %w", err)
	}
	payload, err := json.Marshal(call.body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		r.base+"/twirp/livekit.RoomService/"+call.method, bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	resp, err := r.client.Do(req)
	if err != nil {
		return fmt.Errorf("livekit %s: %w", call.method, err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode/100 == 2 {
		if out == nil {
			return nil
		}
		if err := json.NewDecoder(io.LimitReader(resp.Body, maxRoomAnswer)).Decode(out); err != nil {
			return fmt.Errorf("livekit %s: read the answer: %w", call.method, err)
		}
		return nil
	}
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	var twirp struct {
		Code string `json:"code"`
		Msg  string `json:"msg"`
	}
	// Nothing to remove is not a failure.
	if err := json.Unmarshal(msg, &twirp); err == nil && twirp.Code == "not_found" {
		return nil
	}
	return fmt.Errorf("livekit %s: %s: %s", call.method, resp.Status, strings.TrimSpace(string(msg)))
}
