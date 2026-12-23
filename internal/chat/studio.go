package chat

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
	"github.com/getstoop/stoop/internal/text"
)

// These are initial programs. A club can edit or put away every one of them.
//
//go:embed studio/mines.js
var minesSource string

//go:embed studio/crate.js
var crateSource string

//go:embed studio/note.js
var noteSource string

type studioFrame struct {
	X      int  `json:"x"`
	Y      int  `json:"y"`
	W      int  `json:"w"`
	H      int  `json:"h"`
	Hidden bool `json:"hidden"`
}

type studioWindow struct {
	studioFrame
	ID         string            `json:"id"`
	GitHubRepo string            `json:"githubRepo,omitempty"`
	ChatID     string            `json:"chatId,omitempty"`
	Title      string            `json:"title"`
	Revision   int32             `json:"revision"`
	By         string            `json:"by,omitempty"`
	App        *appClient        `json:"app,omitempty"`
	Source     string            `json:"source,omitempty"`
	State      json.RawMessage   `json:"state,omitempty"`
	Previous   string            `json:"previous,omitempty"`
	View       []creationControl `json:"view,omitempty"`
	CanRestore bool              `json:"canRestore,omitempty"`
}
type studioDesign struct {
	Theme  string                 `json:"theme"`
	Home   string                 `json:"home"`
	Label  string                 `json:"label"`
	Frames map[string]studioFrame `json:"frames,omitempty"`
}
type studioDesk struct {
	studioDesign
	Layout   int32          `json:"layout"`
	Designer string         `json:"designer"`
	Windows  []studioWindow `json:"windows"`
}
type studioDraft struct {
	trial                           studioDesk
	space, owner, id, source, title string
	design                          studioDesign
	layout                          int32
	base                            string
	channel                         bool
	rewind                          json.RawMessage
	rewindRevision                  int32
	provider                        string
	restoring, checkPrevious        bool
	tried                           bool
}

func starterDesk() studioDesk {
	return studioDesk{studioDesign: studioDesign{Theme: "meadow"}, Layout: 1, Windows: []studioWindow{
		{ID: "field", Title: "Minesweeper", Source: minesSource, Revision: 1, studioFrame: studioFrame{90, 54, 438, 570, false}},
		{ID: "records", Title: "Record shop", Source: crateSource, Revision: 1, studioFrame: studioFrame{590, 52, 401, 428, false}},
		{ID: "note", Title: "Club notes", Source: noteSource, Revision: 1, studioFrame: studioFrame{775, 502, 315, 180, false}},
	}}
}

func (d *studioDesk) find(id string) *studioWindow {
	for i := range d.Windows {
		if d.Windows[i].ID == id {
			return &d.Windows[i]
		}
	}
	return nil
}
func (d *studioDesk) design() studioDesign {
	x := d.studioDesign
	x.Frames = map[string]studioFrame{}
	for _, w := range d.Windows {
		x.Frames[w.ID] = w.studioFrame
	}
	return x
}
func (d *studioDesk) arrange(x studioDesign) error {
	if !slices.Contains([]string{"meadow", "dusk", "ink", "paper"}, x.Theme) || len(x.Label) > 64 || (x.Home != "" && x.Home != "chat" && d.find(x.Home) == nil) {
		return creationInvalid("choose a valid desktop")
	}
	for i := range d.Windows {
		w := &d.Windows[i]
		if f, ok := x.Frames[w.ID]; ok {
			if f.W < 240 || f.H < 140 || f.W > 1200 || f.H > 720 || f.X < 0 || f.X+f.W > 1200 || f.Y < 0 || f.Y+f.H > 720 {
				return creationInvalid("keep windows inside the desktop")
			}
			w.studioFrame = f
		}
		if w.ID == x.Home {
			w.Hidden = false
		}
	}
	x.Frames = nil
	d.studioDesign = x
	return nil
}

// Classic activities expose rendered controls. Custom apps expose their
// client bundle and public app data, never rules, previous versions or tokens.
func (m *creationMaker) renderStudio(ctx context.Context, d studioDesk, who string, rev int32, people []string) (*connect.Response[chatv1.StudioResponse], error) {
	d.Windows = slices.Clone(d.Windows)
	for i := range d.Windows {
		w := &d.Windows[i]
		if isApp(w.Source) {
			p, err := parseApp(w.Source)
			if err == nil {
				p.client.Me, p.client.State, p.client.People = who, publicAppState(w.State), people
				w.App = &p.client
			} else {
				w.View = []creationControl{{Type: "text", Label: "Unable to open. Edit or restore this app."}}
			}
		} else {
			result, err := m.run(ctx, w.Source, creationInput{Who: who, State: w.State, People: people})
			if err != nil {
				w.View = []creationControl{{Type: "text", Label: "Unable to open. Edit or restore this activity."}}
			} else {
				w.View = result.View
			}
		}
		w.CanRestore = w.Previous != ""
		w.State, w.Source, w.Previous = nil, "", ""
	}
	data, err := json.Marshal(d)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&chatv1.StudioResponse{DesktopJson: string(data), Revision: rev}), nil
}

func studioConflict() error {
	return connect.NewError(connect.CodeAborted, errors.New("another member just changed this. Try again on the updated desktop"))
}
func (s *Service) studioEvent(space string, change *realtimev1.StudioChanged) {
	change.SpaceId = space
	s.bus.Publish(events.SpaceTopic(space), events.Stamp(&realtimev1.ServerEvent{Payload: &realtimev1.ServerEvent_StudioChanged{StudioChanged: change}}))
}
func (s *Service) Studio(ctx context.Context, req *connect.Request[chatv1.StudioRequest]) (*connect.Response[chatv1.StudioResponse], error) {
	if err := refuseToken(ctx, "the desktop needs a signed-in member"); err != nil {
		return nil, err
	}
	m, r := s.maker, req.Msg
	if m == nil && r.Operation != "changes" {
		return nil, creationInvalid("no studio configured")
	}
	limit := 5000
	if r.Operation == "import" {
		limit = maxAppSource
	}
	if uuid.Validate(r.SpaceId) != nil || len(r.Input) > limit || len(r.AppId) > 64 || len(r.Control) > 128 || len(r.DraftId) > 64 {
		return nil, creationInvalid("check the request size")
	}
	if err := s.requireSpaceMember(ctx, r.SpaceId); err != nil {
		return nil, err
	}
	if r.Operation == "capabilities" {
		return studioPayload(map[string]any{"capabilities": studioCapabilities, "assets": studioAssets})
	}
	if r.Operation == "time" {
		return studioPayload(map[string]any{"now": time.Now().UnixMilli()})
	}
	if r.Operation == "changes" {
		return s.listChanges(ctx, r.SpaceId, r.AppId)
	}
	user := authctx.UserID(ctx)
	if r.Operation == "cursor" {
		if ok, err := m.cursors.Allow(ctx, user); err != nil || !ok {
			return connect.NewResponse(&chatv1.StudioResponse{}), nil
		}
		xs, ys, _ := strings.Cut(r.Input, ",")
		x, e1 := strconv.Atoi(xs)
		y, e2 := strconv.Atoi(ys)
		if e1 != nil || e2 != nil || x < 0 || y < 0 || x > 1200 || y > 720 {
			return nil, creationInvalid("bad coordinates")
		}
		s.studioEvent(r.SpaceId, &realtimev1.StudioChanged{CursorUser: user, X: int32(x), Y: int32(y)})
		return connect.NewResponse(&chatv1.StudioResponse{}), nil
	}
	player, found, err := s.lookupUser(ctx, user)
	if err != nil {
		return nil, err
	}
	if !found || player.Deactivated {
		return nil, creationInvalid("inactive member")
	}
	who := player.Username
	for attempt := 0; attempt < 3; attempt++ {
		var d studioDesk
		var rev int32
		err = s.pool.QueryRow(ctx, "SELECT document,revision FROM space_desktops WHERE space_id=$1", r.SpaceId).Scan(&d, &rev)
		if errors.Is(err, pgx.ErrNoRows) {
			if r.Operation == "get" {
				return connect.NewResponse(&chatv1.StudioResponse{}), nil
			}
			switch r.Operation {
			case "start", "build", "add", "inspect", "trial", "publish", "verify", "repair", "revise", "import":
				d = studioDesk{studioDesign: studioDesign{Theme: "meadow", Home: "chat"}}
			default:
				return nil, creationInvalid("create a desktop first")
			}
		} else if err != nil {
			return nil, err
		}
		var people []string
		private := []string{who, "Guest"}
		switch r.Operation {
		case "trial", "inspect", "add", "build", "edit", "describe", "restoreDraft", "verify", "repair", "revise", "import":
			people = private
		default:
			if r.Operation == "publish" || r.Operation == "here" || slices.ContainsFunc(d.Windows, func(w studioWindow) bool { return isApp(w.Source) }) {
				people, err = s.studioRoster(ctx, r.SpaceId, who)
				if err != nil {
					return nil, err
				}
			}
		}
		w := d.find(r.AppId)
		var checkpoint *studioWindow
		var before studioDesign
		var note string
		restoring, rewind := r.Operation == "restore", false
		if r.Operation != "play" {
			before = d.design()
		}
		switch r.Operation {
		case "here":
			if w == nil {
				return nil, creationInvalid("choose an app channel")
			}
			now := time.Now().Unix()
			present := []string{}
			err = m.rooms.Update(ctx, r.SpaceId+"/"+w.ID, func(old map[string]int64, _ bool) (map[string]int64, time.Duration, bool) {
				next := map[string]int64{who: now}
				for _, name := range people {
					if name != who && old[name] > now-18 {
						next[name] = old[name]
					}
					if next[name] != 0 {
						present = append(present, name)
					}
				}
				return next, 18 * time.Second, true
			})
			if err != nil {
				return nil, err
			}
			return studioPayload(present)
		case "history":
			if w == nil {
				return nil, creationInvalid("choose an app channel")
			}
			versions, e := s.appHistory(ctx, r.SpaceId, w.ID)
			if e != nil {
				return nil, e
			}
			return studioPayload(versions)
		case "get":
			return m.renderStudio(ctx, d, who, rev, people)
		case "start":
			if rev != 0 {
				return m.renderStudio(ctx, d, who, rev, people)
			}
			d = starterDesk()
			before = d.studioDesign
			d.Designer = who
			for i, v := range d.Windows {
				initial, e := m.run(ctx, v.Source, creationInput{Who: who})
				if e != nil {
					return nil, fmt.Errorf("initialize desktop: %w", e)
				}
				d.Windows[i].State = initial.State
			}
		case "githubIssues", "githubRepo":
			if !hasGitHub(w) || m.github == nil {
				return nil, creationInvalid("This app does not have GitHub access")
			}
			if r.Operation == "githubIssues" {
				if r.Input != w.GitHubRepo || w.GitHubRepo == "" {
					return nil, creationInvalid("Select a public repository for the channel")
				}
				feed, e := m.github.issues(ctx, w.GitHubRepo)
				if e != nil {
					return nil, e
				}
				return studioPayload(feed)
			}
			if r.Revision != w.Revision {
				return nil, studioConflict()
			}
			repo := strings.ToLower(strings.TrimSpace(r.Input))
			// Validate the new feed before replacing a working connection.
			if repo != "" {
				if _, e := m.github.issues(ctx, repo); e != nil {
					return nil, e
				}
			}
			w.GitHubRepo, w.By = repo, who
			w.Revision++
		case "play":
			if w == nil || r.Control == "" || len(r.Input) > studioInputLimit(w.Source) {
				return nil, creationInvalid("choose an activity")
			}
			if r.Revision != w.Revision {
				return nil, studioConflict()
			}
			result, e := m.run(ctx, w.Source, creationInput{Who: who, State: w.State, ID: r.Control, Value: r.Input, People: people})
			if e != nil {
				return nil, creationInvalid("this move isn't available. Try a different move or edit the rules")
			}
			w.State = result.State
			w.By = who
			w.Revision++
		case "arrange":
			if d.Layout != r.Revision {
				return nil, studioConflict()
			}
			var design studioDesign
			if json.Unmarshal([]byte(r.Input), &design) != nil {
				return nil, creationInvalid("invalid layout")
			}
			if err = d.arrange(design); err != nil {
				return nil, err
			}
			d.Designer = who
			d.Layout++
		case "describe", "add", "build", "edit", "restoreDraft", "repair", "revise", "import":
			if (r.Operation == "edit" || r.Operation == "restoreDraft") && w == nil {
				return nil, creationInvalid("choose an activity to change")
			}
			var draft studioDraft
			var e error
			switch r.Operation {
			case "restoreDraft":
				draft, e = s.restoreDraft(ctx, r.SpaceId, user, &d, w, r.Revision, r.Control == "rewind")
				draft.restoring = true
			case "repair", "revise":
				draft, e = m.reviseStudio(ctx, r, user, &d)
			case "import":
				draft, e = m.importStudio(ctx, r, user)
			default:
				generator, err := m.provider(r.Provider)
				if err != nil {
					return nil, err
				}
				draft, e = generator.planStudio(ctx, r, &d, user)
				draft.provider = r.Provider
				draft.checkPrevious = isApp(draft.base)
			}
			if e != nil {
				return nil, e
			}
			draft.channel = r.Operation != "describe"
			if e = d.install(ctx, m, draft, who, people); e != nil {
				return nil, e
			}
			// Preserve test moves and the selected player only in the preview.
			// Publishing installs the source on a fresh or current live state.
			if r.Operation == "revise" || r.Operation == "repair" {
				if draft.tried {
					d.find(draft.id).State = draft.trial.find(draft.id).State
				}
				if r.Guest {
					who = "Guest"
				}
			}
			response, e := m.renderStudio(ctx, d, who, rev, people)
			if e != nil {
				return nil, e
			}
			draft.trial = d
			key := rowid.New()
			if e = m.proposals.Set(ctx, key, draft, 30*time.Minute); e != nil {
				return nil, e
			}
			response.Msg.DraftId = key
			return response, nil
		case "trial", "inspect", "verify":
			draft, found, e := m.proposals.Get(ctx, r.DraftId)
			if e != nil {
				return nil, e
			}
			if !found || draft.owner != user || draft.space != r.SpaceId {
				return nil, creationInvalid("make a fresh preview")
			}
			if r.Operation == "verify" {
				return m.appFixtures(ctx, draft)
			}
			if r.Operation == "inspect" {
				if !isApp(draft.source) {
					return nil, creationInvalid("choose a custom app preview")
				}
				b, _ := json.Marshal(map[string]string{"source": draft.source})
				return connect.NewResponse(&chatv1.StudioResponse{DesktopJson: string(b)}), nil
			}
			if r.Guest {
				who = "Guest"
			}
			if r.Control != "" {
				draft.trial.Windows = slices.Clone(draft.trial.Windows)
				test := draft.trial.find(r.AppId)
				if test == nil || len(r.Input) > studioInputLimit(test.Source) {
					return nil, creationInvalid("choose an activity")
				}
				result, e := m.run(ctx, test.Source, creationInput{Who: who, State: test.State, ID: r.Control, Value: r.Input, People: people})
				if e != nil {
					return nil, creationInvalid("this preview couldn't handle that. Try a different description")
				}
				test.State = result.State
				draft.tried = true
				if e = m.proposals.Set(ctx, r.DraftId, draft, 30*time.Minute); e != nil {
					return nil, e
				}
			}
			response, e := m.renderStudio(ctx, draft.trial, who, rev, people)
			if e != nil {
				return nil, e
			}
			response.Msg.DraftId = r.DraftId
			return response, nil
		case "publish":
			note = text.OneLine(r.Input)
			if utf8.RuneCountInString(note) > 240 {
				return nil, creationInvalid("keep the public change note under 241 characters")
			}
			draft, found, e := m.proposals.Get(ctx, r.DraftId)
			if e != nil {
				return nil, e
			}
			if !found || draft.owner != user || draft.space != r.SpaceId {
				return nil, creationInvalid("make a fresh preview")
			}
			restoring, rewind = draft.restoring, draft.rewind != nil
			if before := d.find(draft.id); before != nil && draft.source != "" {
				copy := *before
				checkpoint = &copy
			}
			if e = d.install(ctx, m, draft, who, people); e != nil {
				return nil, e
			}
		case "restore":
			if w == nil || w.Previous == "" || r.Revision != w.Revision {
				return nil, studioConflict()
			}
			if _, err = m.run(ctx, w.Previous, creationInput{Who: who, State: w.State, People: people}); err != nil {
				return nil, creationInvalid("those rules no longer fit the data")
			}
			before := *w
			checkpoint = &before
			w.Previous, w.Source = w.Source, w.Previous
			if p, e := parseApp(w.Source); e == nil {
				w.Title = p.title
			}
			w.Revision++
			w.By = who
			d.Layout++
			d.Designer = who
		default:
			return nil, creationInvalid("unknown studio operation")
		}
		// Compare the full revision at commit. Retry if an unrelated window
		// changed, but never replace a newer move or a newer layout.
		var changes []spaceChange
		if r.Operation != "play" {
			changes = studioChanges(before, d, checkpoint, restoring, rewind, note)
			if r.Operation == "githubRepo" {
				summary := "disconnected GitHub from " + w.Title
				if w.GitHubRepo != "" {
					summary = "connected " + w.GitHubRepo + " to " + w.Title
				}
				changes = append(changes, spaceChange{AppID: w.ID, Summary: summary})
			}
		}
		saved, e := s.saveStudio(ctx, r.SpaceId, user, who, rev, d, checkpoint, changes)
		if e != nil {
			return nil, e
		}
		if !saved {
			continue
		}
		if r.Operation == "publish" {
			_ = m.proposals.Delete(ctx, r.DraftId)
		}
		s.studioEvent(r.SpaceId, &realtimev1.StudioChanged{Revision: rev + 1})
		return m.renderStudio(ctx, d, who, rev+1, people)
	}
	return nil, studioConflict()
}
