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
	design := d.studioDesign
	design.Frames = map[string]studioFrame{}
	for _, w := range d.Windows {
		design.Frames[w.ID] = w.studioFrame
	}
	return design
}
func (d *studioDesk) arrange(design studioDesign) error {
	if !slices.Contains([]string{"meadow", "dusk", "ink", "paper"}, design.Theme) || len(design.Label) > 64 || (design.Home != "" && design.Home != "chat" && d.find(design.Home) == nil) {
		return creationInvalid("choose a valid desktop")
	}
	for i := range d.Windows {
		window := &d.Windows[i]
		if frame, ok := design.Frames[window.ID]; ok {
			if frame.W < 240 || frame.H < 140 || frame.W > 1200 || frame.H > 720 || frame.X < 0 || frame.X+frame.W > 1200 || frame.Y < 0 || frame.Y+frame.H > 720 {
				return creationInvalid("keep windows inside the desktop")
			}
			window.studioFrame = frame
		}
		if window.ID == design.Home {
			window.Hidden = false
		}
	}
	design.Frames = nil
	d.studioDesign = design
	return nil
}

// Classic activities expose rendered controls. Custom apps expose their
// client bundle and public app data, never rules, previous versions or tokens.
func (m *creationMaker) renderStudio(ctx context.Context, desk studioDesk, who string, rev int32, people []string) (*connect.Response[chatv1.StudioResponse], error) {
	desk.Windows = slices.Clone(desk.Windows)
	for i := range desk.Windows {
		window := &desk.Windows[i]
		if isApp(window.Source) {
			program, err := parseApp(window.Source)
			if err == nil {
				program.client.Me, program.client.State, program.client.People = who, publicAppState(window.State), people
				window.App = &program.client
			} else {
				window.View = []creationControl{{Type: "text", Label: "Unable to open. Edit or restore this app."}}
			}
		} else {
			result, err := m.run(ctx, window.Source, creationInput{Who: who, State: window.State, People: people})
			if err != nil {
				window.View = []creationControl{{Type: "text", Label: "Unable to open. Edit or restore this activity."}}
			} else {
				window.View = result.View
			}
		}
		window.CanRestore = window.Previous != ""
		window.State, window.Source, window.Previous = nil, "", ""
	}
	data, err := json.Marshal(desk)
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
	maker, request := s.maker, req.Msg
	if maker == nil && request.Operation != "changes" {
		return nil, creationInvalid("no studio configured")
	}
	limit := 5000
	if request.Operation == "import" {
		limit = maxAppSource
	}
	if uuid.Validate(request.SpaceId) != nil || len(request.Input) > limit || len(request.AppId) > 64 || len(request.Control) > 128 || len(request.DraftId) > 64 {
		return nil, creationInvalid("check the request size")
	}
	if err := s.requireSpaceMember(ctx, request.SpaceId); err != nil {
		return nil, err
	}
	if request.Operation == "capabilities" {
		return studioPayload(map[string]any{"capabilities": studioCapabilities, "assets": studioAssets})
	}
	if request.Operation == "time" {
		return studioPayload(map[string]any{"now": time.Now().UnixMilli()})
	}
	if request.Operation == "changes" {
		return s.listChanges(ctx, request.SpaceId, request.AppId)
	}
	user := authctx.UserID(ctx)
	if request.Operation == "cursor" {
		if ok, err := maker.cursors.Allow(ctx, user); err != nil || !ok {
			return connect.NewResponse(&chatv1.StudioResponse{}), nil
		}
		xs, ys, _ := strings.Cut(request.Input, ",")
		cursorX, e1 := strconv.Atoi(xs)
		cursorY, e2 := strconv.Atoi(ys)
		if e1 != nil || e2 != nil || cursorX < 0 || cursorY < 0 || cursorX > 1200 || cursorY > 720 {
			return nil, creationInvalid("bad coordinates")
		}
		s.studioEvent(request.SpaceId, &realtimev1.StudioChanged{CursorUser: user, X: int32(cursorX), Y: int32(cursorY)})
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
		var desk studioDesk
		var rev int32
		err = s.pool.QueryRow(ctx, "SELECT document,revision FROM space_desktops WHERE space_id=$1", request.SpaceId).Scan(&desk, &rev)
		if errors.Is(err, pgx.ErrNoRows) {
			if request.Operation == "get" {
				return connect.NewResponse(&chatv1.StudioResponse{}), nil
			}
			switch request.Operation {
			case "start", "build", "add", "inspect", "trial", "publish", "verify", "repair", "revise", "import":
				desk = studioDesk{studioDesign: studioDesign{Theme: "meadow", Home: "chat"}}
			default:
				return nil, creationInvalid("create a desktop first")
			}
		} else if err != nil {
			return nil, err
		}
		var people []string
		private := []string{who, "Guest"}
		switch request.Operation {
		case "trial", "inspect", "add", "build", "edit", "describe", "restoreDraft", "verify", "repair", "revise", "import":
			people = private
		default:
			if request.Operation == "publish" || request.Operation == "here" || slices.ContainsFunc(desk.Windows, func(w studioWindow) bool { return isApp(w.Source) }) {
				people, err = s.studioRoster(ctx, request.SpaceId, who)
				if err != nil {
					return nil, err
				}
			}
		}
		window := desk.find(request.AppId)
		var checkpoint *studioWindow
		var before studioDesign
		var note string
		restoring, rewind := request.Operation == "restore", false
		if request.Operation != "play" {
			before = desk.design()
		}
		switch request.Operation {
		case "here":
			if window == nil {
				return nil, creationInvalid("choose an app channel")
			}
			now := time.Now().Unix()
			present := []string{}
			err = maker.rooms.Update(ctx, request.SpaceId+"/"+window.ID, func(old map[string]int64, _ bool) (map[string]int64, time.Duration, bool) {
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
			if window == nil {
				return nil, creationInvalid("choose an app channel")
			}
			versions, historyErr := s.appHistory(ctx, request.SpaceId, window.ID)
			if historyErr != nil {
				return nil, historyErr
			}
			return studioPayload(versions)
		case "get":
			return maker.renderStudio(ctx, desk, who, rev, people)
		case "start":
			if rev != 0 {
				return maker.renderStudio(ctx, desk, who, rev, people)
			}
			desk = starterDesk()
			before = desk.studioDesign
			desk.Designer = who
			for i, v := range desk.Windows {
				initial, initErr := maker.run(ctx, v.Source, creationInput{Who: who})
				if initErr != nil {
					return nil, fmt.Errorf("initialize desktop: %w", initErr)
				}
				desk.Windows[i].State = initial.State
			}
		case "githubIssues", "githubRepo":
			if !hasGitHub(window) || maker.github == nil {
				return nil, creationInvalid("This app does not have GitHub access")
			}
			if request.Operation == "githubIssues" {
				if request.Input != window.GitHubRepo || window.GitHubRepo == "" {
					return nil, creationInvalid("Select a public repository for the channel")
				}
				feed, feedErr := maker.github.issues(ctx, window.GitHubRepo)
				if feedErr != nil {
					return nil, feedErr
				}
				return studioPayload(feed)
			}
			if request.Revision != window.Revision {
				return nil, studioConflict()
			}
			repo := strings.ToLower(strings.TrimSpace(request.Input))
			// Validate the new feed before replacing a working connection.
			if repo != "" {
				if _, e := maker.github.issues(ctx, repo); e != nil {
					return nil, e
				}
			}
			window.GitHubRepo, window.By = repo, who
			window.Revision++
		case "play":
			if window == nil || request.Control == "" || len(request.Input) > studioInputLimit(window.Source) {
				return nil, creationInvalid("choose an activity")
			}
			if request.Revision != window.Revision {
				return nil, studioConflict()
			}
			result, e := maker.run(ctx, window.Source, creationInput{Who: who, State: window.State, ID: request.Control, Value: request.Input, People: people})
			if e != nil {
				return nil, creationInvalid("this move isn't available. Try a different move or edit the rules")
			}
			window.State = result.State
			window.By = who
			window.Revision++
		case "arrange":
			if desk.Layout != request.Revision {
				return nil, studioConflict()
			}
			var design studioDesign
			if json.Unmarshal([]byte(request.Input), &design) != nil {
				return nil, creationInvalid("invalid layout")
			}
			if err = desk.arrange(design); err != nil {
				return nil, err
			}
			desk.Designer = who
			desk.Layout++
		case "describe", "add", "build", "edit", "restoreDraft", "repair", "revise", "import":
			if (request.Operation == "edit" || request.Operation == "restoreDraft") && window == nil {
				return nil, creationInvalid("choose an activity to change")
			}
			var draft studioDraft
			var draftErr error
			switch request.Operation {
			case "restoreDraft":
				draft, draftErr = s.restoreDraft(ctx, request.SpaceId, user, &desk, window, request.Revision, request.Control == "rewind")
				draft.restoring = true
			case "repair", "revise":
				draft, draftErr = maker.reviseStudio(ctx, request, user, &desk)
			case "import":
				draft, draftErr = maker.importStudio(ctx, request, user)
			default:
				generator, err := maker.provider(request.Provider)
				if err != nil {
					return nil, err
				}
				draft, draftErr = generator.planStudio(ctx, request, &desk, user)
				draft.provider = request.Provider
				draft.checkPrevious = isApp(draft.base)
			}
			if draftErr != nil {
				return nil, draftErr
			}
			draft.channel = request.Operation != "describe"
			if draftErr = desk.install(ctx, maker, draft, who, people); draftErr != nil {
				return nil, draftErr
			}
			// Preserve test moves and the selected player only in the preview.
			// Publishing installs the source on a fresh or current live state.
			if request.Operation == "revise" || request.Operation == "repair" {
				if draft.tried {
					desk.find(draft.id).State = draft.trial.find(draft.id).State
				}
				if request.Guest {
					who = "Guest"
				}
			}
			response, draftErr := maker.renderStudio(ctx, desk, who, rev, people)
			if draftErr != nil {
				return nil, draftErr
			}
			draft.trial = desk
			key := rowid.New()
			if draftErr = maker.proposals.Set(ctx, key, draft, 30*time.Minute); draftErr != nil {
				return nil, draftErr
			}
			response.Msg.DraftId = key
			return response, nil
		case "trial", "inspect", "verify":
			draft, found, lookupErr := maker.proposals.Get(ctx, request.DraftId)
			if lookupErr != nil {
				return nil, lookupErr
			}
			if !found || draft.owner != user || draft.space != request.SpaceId {
				return nil, creationInvalid("make a fresh preview")
			}
			if request.Operation == "verify" {
				return maker.appFixtures(ctx, draft)
			}
			if request.Operation == "inspect" {
				if !isApp(draft.source) {
					return nil, creationInvalid("choose a custom app preview")
				}
				b, _ := json.Marshal(map[string]string{"source": draft.source})
				return connect.NewResponse(&chatv1.StudioResponse{DesktopJson: string(b)}), nil
			}
			if request.Guest {
				who = "Guest"
			}
			if request.Control != "" {
				draft.trial.Windows = slices.Clone(draft.trial.Windows)
				test := draft.trial.find(request.AppId)
				if test == nil || len(request.Input) > studioInputLimit(test.Source) {
					return nil, creationInvalid("choose an activity")
				}
				result, trialErr := maker.run(ctx, test.Source, creationInput{Who: who, State: test.State, ID: request.Control, Value: request.Input, People: people})
				if trialErr != nil {
					return nil, creationInvalid("this preview couldn't handle that. Try a different description")
				}
				test.State = result.State
				draft.tried = true
				if trialErr = maker.proposals.Set(ctx, request.DraftId, draft, 30*time.Minute); trialErr != nil {
					return nil, trialErr
				}
			}
			response, lookupErr := maker.renderStudio(ctx, draft.trial, who, rev, people)
			if lookupErr != nil {
				return nil, lookupErr
			}
			response.Msg.DraftId = request.DraftId
			return response, nil
		case "publish":
			note = text.OneLine(request.Input)
			if utf8.RuneCountInString(note) > 240 {
				return nil, creationInvalid("keep the public change note under 241 characters")
			}
			draft, found, lookupErr := maker.proposals.Get(ctx, request.DraftId)
			if lookupErr != nil {
				return nil, lookupErr
			}
			if !found || draft.owner != user || draft.space != request.SpaceId {
				return nil, creationInvalid("make a fresh preview")
			}
			restoring, rewind = draft.restoring, draft.rewind != nil
			if before := desk.find(draft.id); before != nil && draft.source != "" {
				copy := *before
				checkpoint = &copy
			}
			if lookupErr = desk.install(ctx, maker, draft, who, people); lookupErr != nil {
				return nil, lookupErr
			}
		case "restore":
			if window == nil || window.Previous == "" || request.Revision != window.Revision {
				return nil, studioConflict()
			}
			if _, err = maker.run(ctx, window.Previous, creationInput{Who: who, State: window.State, People: people}); err != nil {
				return nil, creationInvalid("those rules no longer fit the data")
			}
			before := *window
			checkpoint = &before
			window.Previous, window.Source = window.Source, window.Previous
			if p, e := parseApp(window.Source); e == nil {
				window.Title = p.title
			}
			window.Revision++
			window.By = who
			desk.Layout++
			desk.Designer = who
		default:
			return nil, creationInvalid("unknown studio operation")
		}
		// Compare the full revision at commit. Retry if an unrelated window
		// changed, but never replace a newer move or a newer layout.
		var changes []spaceChange
		if request.Operation != "play" {
			changes = studioChanges(before, desk, checkpoint, restoring, rewind, note)
			if request.Operation == "githubRepo" {
				summary := "disconnected GitHub from " + window.Title
				if window.GitHubRepo != "" {
					summary = "connected " + window.GitHubRepo + " to " + window.Title
				}
				changes = append(changes, spaceChange{AppID: window.ID, Summary: summary})
			}
		}
		saved, saveErr := s.saveStudio(ctx, request.SpaceId, user, who, rev, desk, checkpoint, changes)
		if saveErr != nil {
			return nil, saveErr
		}
		if !saved {
			continue
		}
		if request.Operation == "publish" {
			_ = maker.proposals.Delete(ctx, request.DraftId)
		}
		s.studioEvent(request.SpaceId, &realtimev1.StudioChanged{Revision: rev + 1})
		return maker.renderStudio(ctx, desk, who, rev+1, people)
	}
	return nil, studioConflict()
}
