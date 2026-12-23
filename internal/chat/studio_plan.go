package chat

import (
	"context"
	"encoding/json"
	"strings"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/rowid"
)

type studioPlan struct {
	Theme string   `json:"theme"`
	Name  string   `json:"name"`
	Home  string   `json:"home"`
	Hide  []string `json:"hide"`
	Show  []string `json:"show"`
	Swap  []string `json:"swap"`
	Add   string   `json:"add"`
	Edit  string   `json:"edit"`
}

const studioInstructions = `You edit an entire group's shared desktop. Reply with ONE JSON object, ONLY fields requested. Omit irrelevant fields.
theme: one of meadow (blue sky and green hills), dusk (pink sunset), ink (dark night), paper (plain light grid).
name: new heading ONLY if asked to rename.
home: ID to open full screen on arrival, "chat" to land in channels, "desktop" for all windows or "new" to focus the activity you add.
hide: array of ids to put away. show: array of ids to bring back. swap: pair of ids to exchange positions.
add: a description of one NEW interactive app to create. Only to create a new game, app or tool! Never use for theming or showing an existing app.
edit: ID of ONE existing app to change the actual rules of. Omit for layout/theme changes.
Use the exact ids of existing activities, never titles. Strings and arrays only. Examples:
"Open to the minefield in a dark room" -> {"home":"field","theme":"ink"}
"Turn us into a pink record shop" -> {"theme":"dusk","home":"records"}
"Add a shared recipe book" -> {"add":"A shared recipe book where members add recipes and browse them"}
"Show everything and use a light grid" -> {"home":"desktop","show":["field","records","note"],"theme":"paper"}`

func (m *creationMaker) planStudio(ctx context.Context, request *chatv1.StudioRequest, desk *studioDesk, user string) (studioDraft, error) {
	out := studioDraft{owner: user, space: request.SpaceId, layout: desk.Layout, design: desk.design()}
	prompt := strings.TrimSpace(request.Input)
	if prompt == "" || len(prompt) > 3000 {
		return out, creationInvalid("describe a short change")
	}
	plan := studioPlan{}
	switch request.Operation {
	case "add", "build":
		plan.Add = prompt
	case "edit":
		plan.Edit = request.AppId
	default:
		if m.throttle != nil {
			if ok, err := m.throttle.Allow(ctx, user); err != nil || !ok {
				return out, creationInvalid("try again in a minute")
			}
		}
		ids := map[string]string{}
		for _, w := range desk.Windows {
			ids[w.ID] = w.Title
		}
		list, _ := json.Marshal(ids)
		select {
		case m.building <- struct{}{}:
		default:
			return out, creationInvalid("another preview is in progress")
		}
		code, planErr := m.complete(ctx, []creationChatLine{{"system", studioInstructions + "\nCurrent activities by ID: " + string(list)}, {"user", prompt}})
		<-m.building
		if planErr != nil {
			return out, connect.NewError(connect.CodeUnavailable, planErr)
		}
		if json.Unmarshal([]byte(code), &plan) != nil {
			return out, creationInvalid("try one change at a time")
		}
	}
	design := &out.design
	if plan.Theme != "" {
		design.Theme = plan.Theme
	}
	if plan.Name != "" {
		design.Label = plan.Name
	}
	if plan.Home != "" {
		design.Home = plan.Home
		if design.Home == "desktop" {
			design.Home = ""
		}
	}
	for _, id := range append(plan.Hide, plan.Show...) {
		frame, ok := design.Frames[id]
		if !ok {
			continue
		}
		frame.Hidden = false
		for _, other := range plan.Hide {
			if id == other {
				frame.Hidden = true
			}
		}
		if frame.Hidden && design.Home == id {
			design.Home = ""
		}
		design.Frames[id] = frame
	}
	if len(plan.Swap) == 2 {
		first, second := plan.Swap[0], plan.Swap[1]
		if desk.find(first) != nil && desk.find(second) != nil {
			design.Frames[first], design.Frames[second] = design.Frames[second], design.Frames[first]
		}
	}
	if plan.Add != "" || plan.Edit != "" {
		var base string
		var state json.RawMessage
		if plan.Edit != "" {
			window := desk.find(plan.Edit)
			if window == nil {
				return out, creationInvalid("choose Edit rules on the activity you want to change")
			}
			out.id, base, state = window.ID, window.Source, window.State
			out.base = base
			frame := design.Frames[window.ID]
			frame.Hidden = false
			design.Frames[window.ID] = frame
			if !isApp(base) {
				prompt += "\nExisting boards may use up to 12 columns and 144 tiles. For records, sleeve(id,title,artist,voteCount,votedByMe) is a clickable element."
			}
		} else {
			if len(desk.Windows) >= 12 {
				return out, creationInvalid("this desktop has 12 activities. Try changing one")
			}
			prompt = plan.Add
			out.id = rowid.New()
			if design.Home == "new" {
				design.Home = out.id
			}
		}
		var err error
		out.source, out.title, err = m.generateProgram(ctx, user, prompt, base, state, request.Operation == "build" || isApp(base))
		if err != nil {
			return out, err
		}
	} else if plan.Theme == "" && plan.Home == "" && plan.Name == "" && len(plan.Hide)+len(plan.Show)+len(plan.Swap) == 0 {
		return out, creationInvalid("describe a layout change, or use Add to invent an activity")
	}
	return out, nil
}

func (d *studioDesk) install(ctx context.Context, maker *creationMaker, draft studioDraft, who string, people []string) error {
	// An independent app change can survive moves, layout edits and changes
	// to other apps while a preview is being tested.
	if draft.channel {
		draft.design = d.design()
	} else if draft.layout != d.Layout {
		return studioConflict()
	}
	if draft.source != "" {
		window := d.find(draft.id)
		if (window == nil && draft.base != "") || (window != nil && window.Source != draft.base) {
			return studioConflict()
		}
		if window == nil {
			if len(d.Windows) >= 12 {
				return creationInvalid("this space has 12 app channels")
			}
			offset := (len(d.Windows) % 4) * 34
			d.Windows = append(d.Windows, studioWindow{ID: draft.id, Title: draft.title, studioFrame: studioFrame{280 + offset, 50 + offset, 440, 490, false}})
			window = &d.Windows[len(d.Windows)-1]
			if isApp(draft.source) {
				window.studioFrame = studioFrame{140, 45, 920, 608, false}
			}
		}
		if draft.rewind != nil {
			if window.Revision != draft.rewindRevision {
				return studioConflict()
			}
			window.State = draft.rewind
		}
		if isApp(draft.source) && window.State != nil {
			if _, why := maker.probeApp(ctx, draft.source, window.State); why != "" {
				return creationInvalid(why)
			}
		}
		check, e := maker.run(ctx, draft.source, creationInput{Who: who, State: window.State, People: people})
		if e != nil {
			return creationInvalid("these rules don't work with the latest moves")
		}
		if window.State == nil {
			window.State = check.State
		}
		window.Previous, window.Source = window.Source, draft.source
		if draft.channel {
			window.Title = draft.title
		}
		window.By = who
		window.Revision++
	}
	if err := d.arrange(draft.design); err != nil {
		return err
	}
	d.Layout++
	d.Designer = who
	return nil
}
