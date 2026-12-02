package realtime

import (
	"sync"
	"time"
)

// sessions counts the open sockets of each session, so the server can say
// whether a session's app is in front right now, and remembers when each
// last reported use. In memory like presence: a restart drops it and
// everyone reconnects.
type sessions struct {
	mu    sync.Mutex
	conns map[string]*session
	// people holds the same entries by person, so asking about one person
	// reads only their sessions.
	people map[string]map[string]*session
	now    func() time.Time
}

// session is one session with at least one socket open.
type session struct {
	userID  string
	sockets int
	// active is when the session last sent an active event; zero until
	// it does.
	active time.Time
}

func newSessions() *sessions {
	return &sessions{conns: map[string]*session{}, people: map[string]map[string]*session{}, now: time.Now}
}

func (s *sessions) open(userID, sessionID string) {
	if sessionID == "" {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := s.conns[sessionID]
	if entry == nil {
		entry = &session{userID: userID}
		s.conns[sessionID] = entry
		if s.people[userID] == nil {
			s.people[userID] = map[string]*session{}
		}
		s.people[userID][sessionID] = entry
	}
	entry.sockets++
}

// close counts a closed socket. The last one deletes the entry, and what
// it reported goes with it.
func (s *sessions) close(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	entry := s.conns[sessionID]
	if entry == nil {
		return
	}
	if entry.sockets > 1 {
		entry.sockets--
		return
	}
	delete(s.conns, sessionID)
	delete(s.people[entry.userID], sessionID)
	if len(s.people[entry.userID]) == 0 {
		delete(s.people, entry.userID)
	}
}

func (s *sessions) connected(sessionID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.conns[sessionID] != nil
}

// markActive notes that a connected session reported use just now.
func (s *sessions) markActive(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entry := s.conns[sessionID]; entry != nil {
		entry.active = s.now()
	}
}

// activeElsewhere is whether any of the person's connected sessions but
// exceptSessionID reported use within the window.
func (s *sessions) activeElsewhere(userID, exceptSessionID string, within time.Duration) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	for sessionID, entry := range s.people[userID] {
		if sessionID == exceptSessionID || entry.active.IsZero() {
			continue
		}
		if now.Sub(entry.active) <= within {
			return true
		}
	}
	return false
}

// SessionConnected says whether at least one socket opened with this
// session is open on this server now. It turns false as soon as the
// gateway sees the socket close; a peer that vanished without closing is
// seen at the next ping (see realtime.md). An empty id is never connected.
func (g *Gateway) SessionConnected(sessionID string) bool {
	if sessionID == "" {
		return false
	}
	return g.sessions.connected(sessionID)
}

// ActiveElsewhere says whether the person used another of their devices
// within the window: any session of theirs other than exceptSessionID
// that has a socket open now and sent an active event that recently. A
// session's report is forgotten when its last socket closes.
func (g *Gateway) ActiveElsewhere(userID, exceptSessionID string, within time.Duration) bool {
	return g.sessions.activeElsewhere(userID, exceptSessionID, within)
}
