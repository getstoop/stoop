package chat

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/rowid"
)

func creationInvalid(reason string) error {
	return connect.NewError(connect.CodeInvalidArgument, errors.New(reason))
}

// RunCreation is deliberately session-only. Only the server can write
// a program or identify a player. A client submits a prompt or a move.
func (s *Service) RunCreation(ctx context.Context, req *connect.Request[chatv1.RunCreationRequest]) (*connect.Response[chatv1.RunCreationResponse], error) {
	if err := refuseToken(ctx, "creations require an app session"); err != nil {
		return nil, err
	}
	m := s.maker
	if m == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this server has no creation model configured"))
	}
	r := req.Msg
	if uuid.Validate(r.ChannelId) != nil || (r.MessageId != "" && uuid.Validate(r.MessageId) != nil) || len(r.Prompt) > 4000 || len(r.Input) > 600 || len(r.Control) > 128 || len(r.DraftId) > 64 {
		return nil, creationInvalid("check the channel, prompt or input length")
	}
	ch, _, err := s.writableChannel(ctx, r.ChannelId)
	if err != nil {
		return nil, err
	}
	if isDM(ch) || isVoice(ch) || ch.PostPolicy == postPolicyAdmins {
		return nil, creationInvalid("choose a regular text channel")
	}
	id := authctx.UserID(ctx)
	player, found, err := s.lookupUser(ctx, id)
	if err != nil {
		return nil, err
	}
	if !found || player.Deactivated {
		return nil, errChannelNotFound()
	}
	who := player.Username
	var live creationRecord
	if r.MessageId != "" {
		live, err = s.readCreation(ctx, ch.ID, r.MessageId, r.Operation == "previous")
		if err != nil {
			return nil, err
		}
	}
	d := creationDraft{creationRecord: live, owner: id, channel: ch.ID, message: r.MessageId}
	if r.DraftId != "" {
		d, found, err = m.drafts.Get(ctx, r.DraftId)
		if err != nil {
			return nil, err
		}
		if !found || d.owner != id || d.channel != ch.ID || d.message != r.MessageId {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("draft expired. Make a fresh preview"))
		}
	}
	out := &chatv1.RunCreationResponse{}
	switch r.Operation {
	case "generate", "previous", "preview":
		if r.Operation == "previous" {
			if r.MessageId == "" || r.DraftId != "" {
				return nil, creationInvalid("choose a published version")
			}
			d.id = rowid.New()
		}
		if r.Operation == "generate" {
			prompt := strings.TrimSpace(r.Prompt)
			if prompt == "" {
				return nil, creationInvalid("describe what you want to make")
			}
			// Rebuild unpublished drafts from the new init() even when the
			// prompt changes their state shape. Shared versions always
			// start from the live record, never a preview move.
			d.state = live.state
			base := d.source
			generator, e := m.provider(r.Provider)
			if e != nil {
				return nil, e
			}
			d.source, d.title, err = generator.generate(ctx, id, prompt, base, d.state)
			if err != nil {
				return nil, err
			}
			if _, err = s.accessChannel(ctx, ch.ID); err != nil {
				return nil, err
			}
			d.id = rowid.New()
			d.preview = nil
		}
		if d.id == "" {
			return nil, creationInvalid("make a preview first")
		}
		if r.Guest {
			who = "Guest"
		}
		if d.state == nil {
			initial, err := m.run(ctx, d.source, creationInput{Who: who})
			if err != nil {
				return nil, creationInvalid("could not start this preview")
			}
			d.state = initial.State
		}
		if d.preview == nil || r.Reset_ {
			d.preview = d.state
		}
		input := creationInput{Who: who, State: d.preview}
		if r.Operation == "preview" && !r.Reset_ {
			input.ID = r.Control
			input.Value = r.Input
		}
		result, err := m.run(ctx, d.source, input)
		if err != nil {
			return nil, creationInvalid("this preview couldn't handle that action. Describe a fix or reset it")
		}
		if input.ID != "" {
			d.preview = result.State
		}
		if err = m.drafts.Set(ctx, d.id, d, 30*time.Minute); err != nil {
			return nil, err
		}
		out.Title = d.title
		out.DraftId = d.id
		out.Version = d.version + 1
		out.Revision = d.revision
		out.ViewJson = encodedView(result)
	case "publish":
		if r.DraftId == "" {
			return nil, creationInvalid("preview before publishing")
		}
		if r.MessageId == "" {
			sent, err := s.sendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: ch.ID, Content: "✦ " + d.title}), &d)
			if err != nil {
				return nil, err
			}
			out.Message = sent.Msg.Message
		} else {
			if d.version != live.version {
				return nil, creationConflict()
			}
			// Keep all moves made while editing. Preview clicks are never saved.
			if _, err = m.run(ctx, d.source, creationInput{Who: who, State: live.state}); err != nil {
				return nil, creationInvalid("this change doesn't fit the latest data. Revise your draft")
			}
			live.source, live.title = d.source, d.title
			out.Message, err = s.commitCreation(ctx, ch, r.MessageId, live, true)
			if err != nil {
				return nil, err
			}
		}
		_ = m.drafts.Delete(ctx, d.id)
	case "view", "play":
		if r.MessageId == "" || r.DraftId != "" {
			return nil, creationInvalid("choose a shared creation")
		}
		input := creationInput{Who: who, State: live.state}
		if r.Operation == "play" {
			if r.Revision != live.revision {
				return nil, creationConflict()
			}
			if r.Control == "" {
				return nil, creationInvalid("choose an action")
			}
			input.ID = r.Control
			input.Value = r.Input
		}
		result, err := m.run(ctx, live.source, input)
		if err != nil {
			return nil, creationInvalid("that didn't work. Change the rules or restore the previous version")
		}
		if r.Operation == "play" {
			live.state = result.State
			out.Message, err = s.commitCreation(ctx, ch, r.MessageId, live, false)
			if err != nil {
				return nil, err
			}
			live.revision++
		}
		out.Title = live.title
		out.Version = live.version
		out.Revision = live.revision
		out.ViewJson = encodedView(result)
		if editor, found, _ := s.lookupUser(ctx, live.editor); found && !editor.Deleted {
			out.Editor = editor.Username
		}
	default:
		return nil, creationInvalid("unknown creation action")
	}
	return connect.NewResponse(out), nil
}

func encodedView(result creationResult) string {
	data, _ := json.Marshal(result.View)
	return string(data)
}
