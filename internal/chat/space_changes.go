package chat

import (
	"context"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/dbgen"
)

// Use only public, server-selected descriptions. Notes are explicitly shared
// at publication. Prompts, private channels and individual moves stay out.
type spaceChange struct {
	ID      int64     `json:"id"`
	AppID   string    `json:"appId,omitempty"`
	By      string    `json:"by,omitempty"`
	Summary string    `json:"summary"`
	Note    string    `json:"note,omitempty"`
	At      time.Time `json:"at"`
}

func writeChange(ctx context.Context, queries *dbgen.Queries, space, user string, change spaceChange) error {
	var actor *string
	if user != "" {
		actor = &user
	}
	if err := queries.WriteSpaceChange(ctx, dbgen.WriteSpaceChangeParams{SpaceID: space, AppID: change.AppID, ActorID: actor, Summary: change.Summary, Note: change.Note}); err != nil {
		return err
	}
	return queries.TrimSpaceChanges(ctx, space)
}

func (s *Service) listChanges(ctx context.Context, space, app string) (*connect.Response[chatv1.StudioResponse], error) {
	rows, err := s.q.ListSpaceChanges(ctx, dbgen.ListSpaceChangesParams{SpaceID: space, AppID: app})
	if err != nil {
		return nil, err
	}
	changes := make([]spaceChange, 0, len(rows))
	for _, r := range rows {
		changes = append(changes, spaceChange{ID: r.ID, AppID: r.AppID, By: r.Author, Summary: r.Summary, Note: r.Note, At: r.CreatedAt})
	}
	return studioPayload(changes)
}

func settingChanges(before, after dbgen.Space) string {
	var fields []string
	if before.Name != after.Name {
		fields = append(fields, "space name")
	}
	if before.Description != after.Description {
		fields = append(fields, "description")
	}
	if before.Welcome != after.Welcome {
		fields = append(fields, "welcome message")
	}
	if before.MembersCanInvite != after.MembersCanInvite {
		fields = append(fields, "invite permissions")
	}
	if before.VoiceEnabled != after.VoiceEnabled {
		fields = append(fields, "voice settings")
	}
	if before.WelcomeNewMembers != after.WelcomeNewMembers {
		fields = append(fields, "member greetings")
	}
	if !sameID(before.DefaultChannelID, after.DefaultChannelID) {
		fields = append(fields, "default channel")
	}
	if len(fields) == 0 {
		return ""
	}
	return "updated the " + strings.Join(fields, ", ")
}
func sameID(a, b *string) bool { return a == b || (a != nil && b != nil && *a == *b) }

func studioChanges(before studioDesign, desk studioDesk, previous *studioWindow, restoring, rewind bool, note string) []spaceChange {
	var changes []spaceChange
	add := func(id, summary, note string) {
		changes = append(changes, spaceChange{AppID: id, Summary: summary, Note: note})
	}
	moved := false
	for _, window := range desk.Windows {
		old, existed := before.Frames[window.ID]
		if !existed {
			add(window.ID, "created "+window.Title, note)
			continue
		}
		if previous != nil && previous.ID == window.ID {
			action := "updated " + window.Title
			if restoring {
				action = "restored an earlier version of " + window.Title
				if rewind {
					action = "restored " + window.Title + " and its saved data"
				}
			}
			if previous.Title != window.Title {
				action += fmt.Sprintf(" (formerly %s)", previous.Title)
			}
			add(window.ID, action, note)
		}
		if old.Hidden != window.Hidden {
			if window.Hidden {
				add(window.ID, "hid "+window.Title+" from the sidebar", "")
			} else {
				add(window.ID, "returned "+window.Title+" to the sidebar", "")
			}
		}
		old.Hidden = window.Hidden
		moved = moved || old != window.studioFrame
	}
	if before.Home != desk.Home {
		if home := desk.find(desk.Home); home != nil {
			add(home.ID, "made "+home.Title+" the home channel", "")
		} else {
			add("", "set the space to open in chat", "")
		}
	}
	if before.Label != desk.Label {
		add("", "changed the desktop name", "")
	}
	if before.Theme != desk.Theme {
		add("", "changed the desktop theme to "+desk.Theme, "")
	}
	if moved {
		add("", "rearranged the classic desktop", "")
	}
	return changes
}
