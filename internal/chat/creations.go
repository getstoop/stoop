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
	maker := s.maker
	if maker == nil {
		return nil, connect.NewError(connect.CodeFailedPrecondition, errors.New("this server has no creation model configured"))
	}
	request := req.Msg
	if uuid.Validate(request.ChannelId) != nil || (request.MessageId != "" && uuid.Validate(request.MessageId) != nil) || len(request.Prompt) > 4000 || len(request.Input) > 600 || len(request.Control) > 128 || len(request.DraftId) > 64 {
		return nil, creationInvalid("check the channel, prompt or input length")
	}
	ch, _, err := s.writableChannel(ctx, request.ChannelId)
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
	if request.MessageId != "" {
		live, err = s.readCreation(ctx, ch.ID, request.MessageId, request.Operation == "previous")
		if err != nil {
			return nil, err
		}
	}
	draft := creationDraft{creationRecord: live, owner: id, channel: ch.ID, message: request.MessageId}
	if request.DraftId != "" {
		draft, found, err = maker.drafts.Get(ctx, request.DraftId)
		if err != nil {
			return nil, err
		}
		if !found || draft.owner != id || draft.channel != ch.ID || draft.message != request.MessageId {
			return nil, connect.NewError(connect.CodeNotFound, errors.New("draft expired. Make a fresh preview"))
		}
	}
	out := &chatv1.RunCreationResponse{}
	switch request.Operation {
	case "generate", "previous", "preview":
		if request.Operation == "previous" {
			if request.MessageId == "" || request.DraftId != "" {
				return nil, creationInvalid("choose a published version")
			}
			draft.id = rowid.New()
		}
		if request.Operation == "generate" {
			prompt := strings.TrimSpace(request.Prompt)
			if prompt == "" {
				return nil, creationInvalid("describe what you want to make")
			}
			// Rebuild unpublished drafts from the new init() even when the
			// prompt changes their state shape. Shared versions always
			// start from the live record, never a preview move.
			draft.state = live.state
			base := draft.source
			generator, providerErr := maker.provider(request.Provider)
			if providerErr != nil {
				return nil, providerErr
			}
			draft.source, draft.title, err = generator.generate(ctx, id, prompt, base, draft.state)
			if err != nil {
				return nil, err
			}
			if _, err = s.accessChannel(ctx, ch.ID); err != nil {
				return nil, err
			}
			draft.id = rowid.New()
			draft.preview = nil
		}
		if draft.id == "" {
			return nil, creationInvalid("make a preview first")
		}
		if request.Guest {
			who = "Guest"
		}
		if draft.state == nil {
			initial, err := maker.run(ctx, draft.source, creationInput{Who: who})
			if err != nil {
				return nil, creationInvalid("could not start this preview")
			}
			draft.state = initial.State
		}
		if draft.preview == nil || request.Reset_ {
			draft.preview = draft.state
		}
		input := creationInput{Who: who, State: draft.preview}
		if request.Operation == "preview" && !request.Reset_ {
			input.ID = request.Control
			input.Value = request.Input
		}
		result, err := maker.run(ctx, draft.source, input)
		if err != nil {
			return nil, creationInvalid("this preview couldn't handle that action. Describe a fix or reset it")
		}
		if input.ID != "" {
			draft.preview = result.State
		}
		if err = maker.drafts.Set(ctx, draft.id, draft, 30*time.Minute); err != nil {
			return nil, err
		}
		out.Title = draft.title
		out.DraftId = draft.id
		out.Version = draft.version + 1
		out.Revision = draft.revision
		out.ViewJson = encodedView(result)
	case "publish":
		if request.DraftId == "" {
			return nil, creationInvalid("preview before publishing")
		}
		if request.MessageId == "" {
			sent, err := s.sendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: ch.ID, Content: "✦ " + draft.title}), &draft)
			if err != nil {
				return nil, err
			}
			out.Message = sent.Msg.Message
		} else {
			if draft.version != live.version {
				return nil, creationConflict()
			}
			// Keep all moves made while editing. Preview clicks are never saved.
			if _, err = maker.run(ctx, draft.source, creationInput{Who: who, State: live.state}); err != nil {
				return nil, creationInvalid("this change doesn't fit the latest data. Revise your draft")
			}
			live.source, live.title = draft.source, draft.title
			out.Message, err = s.commitCreation(ctx, ch, request.MessageId, live, true)
			if err != nil {
				return nil, err
			}
		}
		_ = maker.drafts.Delete(ctx, draft.id)
	case "view", "play":
		if request.MessageId == "" || request.DraftId != "" {
			return nil, creationInvalid("choose a shared creation")
		}
		input := creationInput{Who: who, State: live.state}
		if request.Operation == "play" {
			if request.Revision != live.revision {
				return nil, creationConflict()
			}
			if request.Control == "" {
				return nil, creationInvalid("choose an action")
			}
			input.ID = request.Control
			input.Value = request.Input
		}
		result, err := maker.run(ctx, live.source, input)
		if err != nil {
			return nil, creationInvalid("that didn't work. Change the rules or restore the previous version")
		}
		if request.Operation == "play" {
			live.state = result.State
			out.Message, err = s.commitCreation(ctx, ch, request.MessageId, live, false)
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
