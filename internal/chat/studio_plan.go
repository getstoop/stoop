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

func (m *creationMaker) planStudio(ctx context.Context, r *chatv1.StudioRequest, d *studioDesk, user string) (studioDraft, error) {
	out := studioDraft{owner: user, space: r.SpaceId, layout: d.Layout, design: d.design()}
	prompt := strings.TrimSpace(r.Input)
	if prompt == "" || len(prompt) > 3000 {
		return out, creationInvalid("describe a short change")
	}
	plan := studioPlan{}
	switch r.Operation {
	case "add", "build":
		plan.Add = prompt
	case "edit":
		plan.Edit = r.AppId
	default:
		if m.throttle != nil {
			if ok, err := m.throttle.Allow(ctx, user); err != nil || !ok {
				return out, creationInvalid("try again in a minute")
			}
		}
		ids := map[string]string{}
		for _, w := range d.Windows {
			ids[w.ID] = w.Title
		}
		list, _ := json.Marshal(ids)
		select {
		case m.building <- struct{}{}:
		default:
			return out, creationInvalid("another preview is in progress")
		}
		code, e := m.complete(ctx, []creationChatLine{{"system", studioInstructions + "\nCurrent activities by ID: " + string(list)}, {"user", prompt}})
		<-m.building
		if e != nil {
			return out, connect.NewError(connect.CodeUnavailable, e)
		}
		if json.Unmarshal([]byte(code), &plan) != nil {
			return out, creationInvalid("try one change at a time")
		}
	}
	x := &out.design
	if plan.Theme != "" {
		x.Theme = plan.Theme
	}
	if plan.Name != "" {
		x.Label = plan.Name
	}
	if plan.Home != "" {
		x.Home = plan.Home
		if x.Home == "desktop" {
			x.Home = ""
		}
	}
	for _, id := range append(plan.Hide, plan.Show...) {
		f, ok := x.Frames[id]
		if !ok {
			continue
		}
		f.Hidden = false
		for _, other := range plan.Hide {
			if id == other {
				f.Hidden = true
			}
		}
		if f.Hidden && x.Home == id {
			x.Home = ""
		}
		x.Frames[id] = f
	}
	if len(plan.Swap) == 2 {
		a, b := plan.Swap[0], plan.Swap[1]
		if d.find(a) != nil && d.find(b) != nil {
			x.Frames[a], x.Frames[b] = x.Frames[b], x.Frames[a]
		}
	}
	if plan.Add != "" || plan.Edit != "" {
		var base string
		var state json.RawMessage
		if plan.Edit != "" {
			w := d.find(plan.Edit)
			if w == nil {
				return out, creationInvalid("choose Edit rules on the activity you want to change")
			}
			out.id, base, state = w.ID, w.Source, w.State
			out.base = base
			f := x.Frames[w.ID]
			f.Hidden = false
			x.Frames[w.ID] = f
			if !isApp(base) {
				prompt += "\nExisting boards may use up to 12 columns and 144 tiles. For records, sleeve(id,title,artist,voteCount,votedByMe) is a clickable element."
			}
		} else {
			if len(d.Windows) >= 12 {
				return out, creationInvalid("this desktop has 12 activities. Try changing one")
			}
			prompt = plan.Add
			out.id = rowid.New()
			if x.Home == "new" {
				x.Home = out.id
			}
		}
		var err error
		out.source, out.title, err = m.generateProgram(ctx, user, prompt, base, state, r.Operation == "build" || isApp(base))
		if err != nil {
			return out, err
		}
	} else if plan.Theme == "" && plan.Home == "" && plan.Name == "" && len(plan.Hide)+len(plan.Show)+len(plan.Swap) == 0 {
		return out, creationInvalid("describe a layout change, or use Add to invent an activity")
	}
	return out, nil
}

func (d *studioDesk) install(ctx context.Context, m *creationMaker, p studioDraft, who string, people []string) error {
	// An independent app change can survive moves, layout edits and changes
	// to other apps while a preview is being tested.
	if p.channel {
		p.design = d.design()
	} else if p.layout != d.Layout {
		return studioConflict()
	}
	if p.source != "" {
		w := d.find(p.id)
		if (w == nil && p.base != "") || (w != nil && w.Source != p.base) {
			return studioConflict()
		}
		if w == nil {
			if len(d.Windows) >= 12 {
				return creationInvalid("this space has 12 app channels")
			}
			offset := (len(d.Windows) % 4) * 34
			d.Windows = append(d.Windows, studioWindow{ID: p.id, Title: p.title, studioFrame: studioFrame{280 + offset, 50 + offset, 440, 490, false}})
			w = &d.Windows[len(d.Windows)-1]
			if isApp(p.source) {
				w.studioFrame = studioFrame{140, 45, 920, 608, false}
			}
		}
		if p.rewind != nil {
			if w.Revision != p.rewindRevision {
				return studioConflict()
			}
			w.State = p.rewind
		}
		if isApp(p.source) && w.State != nil {
			if _, why := m.probeApp(ctx, p.source, w.State); why != "" {
				return creationInvalid(why)
			}
		}
		check, e := m.run(ctx, p.source, creationInput{Who: who, State: w.State, People: people})
		if e != nil {
			return creationInvalid("these rules don't work with the latest moves")
		}
		if w.State == nil {
			w.State = check.State
		}
		w.Previous, w.Source = w.Source, p.source
		if p.channel {
			w.Title = p.title
		}
		w.By = who
		w.Revision++
	}
	if err := d.arrange(p.design); err != nil {
		return err
	}
	d.Layout++
	d.Designer = who
	return nil
}
