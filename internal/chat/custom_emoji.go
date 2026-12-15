package chat

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"strings"

	"connectrpc.com/connect"
	"google.golang.org/protobuf/types/known/timestamppb"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// Custom emoji: the server's one list of uploaded images, each under a
// :name:. See docs/architecture/messaging.md → Custom emoji.

// MaxCustomEmoji is how many emoji the server holds. The limits on their
// images are the files module's (files.MaxEmojiUploadBytes and beside it).
const MaxCustomEmoji = 500

// EmojiImages is chat's port onto the files module: re-encode an upload
// and store it as an emoji's files. Its refusals are Connect errors that
// name the image field.
type EmojiImages interface {
	// StoreEmojiImage returns the image's file id, and for an animated
	// one the id of its still, "" otherwise.
	StoreEmojiImage(ctx context.Context, ownerID string, data []byte) (fileID, stillFileID string, err error)
}

// EmojiPolicy is chat's port onto the instance module's emoji_creation
// setting.
type EmojiPolicy interface {
	// SpaceAdminsMayAddEmoji is whether the owners and admins of spaces
	// may add emoji as well as server admins.
	SpaceAdminsMayAddEmoji(ctx context.Context) (bool, error)
}

// People is chat's port onto auth for an event the whole server hears.
type People interface {
	// ActivePersonIDs is every person who may sign in.
	ActivePersonIDs(ctx context.Context) ([]string, error)
}

// UseCustomEmoji wires the ports custom emoji need.
func (s *Service) UseCustomEmoji(images EmojiImages, policy EmojiPolicy, people People) {
	s.emojiImages, s.emojiPolicy, s.everyone = images, policy, people
}

var emojiNameRE = regexp.MustCompile(`^[a-z0-9_]{2,32}$`)

// standardEmojiNames are the shortcodes of the standard emoji a custom
// name could collide with, written from web/src/core/shortcodes.ts by
// web/src/api/standardEmojiNames.test.ts, which fails when they differ.
//
//go:embed standard_emoji_names.txt
var standardEmojiNamesFile string

var standardEmojiNames = func() map[string]bool {
	names := map[string]bool{}
	for _, name := range strings.Fields(standardEmojiNamesFile) {
		names[name] = true
	}
	return names
}()

var (
	errEmojiName         = errors.New("Use 2 to 32 letters, numbers and underscores.")
	errEmojiFull         = fmt.Errorf("This server has %d emoji, the most it can hold. Remove one to add another.", MaxCustomEmoji)
	errMayNotAddEmoji    = errors.New("You can’t add emoji on this server.")
	errMayNotRemoveEmoji = errors.New("You can’t remove this emoji.")
)

// errEmojiNameTaken answers a name another emoji, custom or standard,
// already has, in the same words for both.
func errEmojiNameTaken(name string) error {
	return apierr.Field(connect.CodeAlreadyExists, "name", fmt.Errorf("There’s already an emoji called :%s:.", name))
}

func (s *Service) ListCustomEmoji(ctx context.Context, _ *connect.Request[chatv1.ListCustomEmojiRequest]) (*connect.Response[chatv1.ListCustomEmojiResponse], error) {
	rows, err := s.q.ListCustomEmoji(ctx)
	if err != nil {
		return nil, fmt.Errorf("list custom emoji: %w", err)
	}
	mayAdd, err := s.mayAddEmoji(ctx)
	if err != nil {
		return nil, err
	}
	creators := make([]string, len(rows))
	for i, row := range rows {
		creators[i] = row.CreatedBy
	}
	authors, err := s.resolveAuthors(ctx, creators)
	if err != nil {
		return nil, err
	}
	out := make([]*chatv1.CustomEmoji, len(rows))
	for i, row := range rows {
		out[i] = customEmojiProto(row, authors, mayRemoveEmoji(ctx, row, mayAdd))
	}
	return connect.NewResponse(&chatv1.ListCustomEmojiResponse{Emoji: out, MayAdd: mayAdd}), nil
}

func (s *Service) AddCustomEmoji(ctx context.Context, req *connect.Request[chatv1.AddCustomEmojiRequest]) (*connect.Response[chatv1.AddCustomEmojiResponse], error) {
	mayAdd, err := s.mayAddEmoji(ctx)
	if err != nil {
		return nil, err
	}
	if !mayAdd {
		return nil, connect.NewError(connect.CodePermissionDenied, errMayNotAddEmoji)
	}
	name := strings.ToLower(strings.TrimSpace(req.Msg.Name))
	if !emojiNameRE.MatchString(name) {
		return nil, apierr.Field(connect.CodeInvalidArgument, "name", errEmojiName)
	}
	if standardEmojiNames[name] {
		return nil, errEmojiNameTaken(name)
	}
	// The cheap refusals before the image is decoded; the insert below
	// is what holds them.
	taken, err := s.q.CustomEmojiNameTaken(ctx, name)
	if err != nil {
		return nil, fmt.Errorf("check emoji name: %w", err)
	}
	if taken {
		return nil, errEmojiNameTaken(name)
	}
	count, err := s.q.CountCustomEmoji(ctx)
	if err != nil {
		return nil, fmt.Errorf("count custom emoji: %w", err)
	}
	if count >= MaxCustomEmoji {
		return nil, connect.NewError(connect.CodeResourceExhausted, errEmojiFull)
	}

	userID := authctx.UserID(ctx)
	// Read before anything is stored, so a failure here leaves nothing.
	authors, err := s.resolveAuthors(ctx, []string{userID})
	if err != nil {
		return nil, err
	}
	fileID, stillFileID, err := s.emojiImages.StoreEmojiImage(ctx, userID, req.Msg.Image)
	if err != nil {
		return nil, err
	}
	params := dbgen.CreateCustomEmojiParams{ID: rowid.New(), Name: name, FileID: fileID, CreatedBy: userID}
	if stillFileID != "" {
		params.StillFileID = &stillFileID
	}
	var row dbgen.CustomEmoji
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if err := qtx.LockCustomEmoji(ctx); err != nil {
			return fmt.Errorf("lock custom emoji: %w", err)
		}
		count, err := qtx.CountCustomEmoji(ctx)
		if err != nil {
			return fmt.Errorf("count custom emoji: %w", err)
		}
		if count >= MaxCustomEmoji {
			return connect.NewError(connect.CodeResourceExhausted, errEmojiFull)
		}
		row, err = qtx.CreateCustomEmoji(ctx, params)
		if db.HasCode(err, db.UniqueViolation) {
			return errEmojiNameTaken(name)
		}
		if err != nil {
			return fmt.Errorf("create custom emoji: %w", err)
		}
		return nil
	})
	if err != nil {
		s.deleteEmojiFiles(ctx, params.FileID, stillFileID)
		return nil, err
	}
	s.publishCustomEmojiChanged(ctx)
	return connect.NewResponse(&chatv1.AddCustomEmojiResponse{Emoji: customEmojiProto(row, authors, true)}), nil
}

func (s *Service) RemoveCustomEmoji(ctx context.Context, req *connect.Request[chatv1.RemoveCustomEmojiRequest]) (*connect.Response[chatv1.RemoveCustomEmojiResponse], error) {
	if err := rowid.Require(req.Msg.Id, "emoji"); err != nil {
		return nil, err
	}
	row, err := s.q.GetCustomEmoji(ctx, req.Msg.Id)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "emoji")
	}
	mayAdd, err := s.mayAddEmoji(ctx)
	if err != nil {
		return nil, err
	}
	if !mayRemoveEmoji(ctx, row, mayAdd) {
		return nil, connect.NewError(connect.CodePermissionDenied, errMayNotRemoveEmoji)
	}
	row, err = s.q.DeleteCustomEmoji(ctx, row.ID)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "emoji")
	}
	var stillFileID string
	if row.StillFileID != nil {
		stillFileID = *row.StillFileID
	}
	s.deleteEmojiFiles(ctx, row.FileID, stillFileID)
	s.publishCustomEmojiChanged(ctx)
	return connect.NewResponse(&chatv1.RemoveCustomEmojiResponse{}), nil
}

// mayAddEmoji is whether the caller may add custom emoji, with a
// credential that covers emoji.manage: a server admin always; the owner
// or an admin of any space while the server lets them.
func (s *Service) mayAddEmoji(ctx context.Context) (bool, error) {
	if !authctx.Covers(ctx, authctx.EmojiManage) {
		return false, nil
	}
	if authctx.Holds(ctx, authctx.EmojiManage) {
		return true, nil
	}
	spaceAdmins, err := s.emojiPolicy.SpaceAdminsMayAddEmoji(ctx)
	if err != nil {
		return false, fmt.Errorf("read emoji policy: %w", err)
	}
	if !spaceAdmins {
		return false, nil
	}
	admin, err := s.AdminOfAnySpace(ctx, authctx.UserID(ctx))
	if err != nil {
		return false, fmt.Errorf("check space roles: %w", err)
	}
	return admin, nil
}

// mayRemoveEmoji: a server admin removes any emoji; anyone else one they
// added, and only while they may still add.
func mayRemoveEmoji(ctx context.Context, row dbgen.CustomEmoji, mayAdd bool) bool {
	if authctx.Allows(ctx, authctx.EmojiManage) {
		return true
	}
	return mayAdd && row.CreatedBy == authctx.UserID(ctx)
}

// deleteEmojiFiles removes an emoji's files once nothing names them.
// Best effort: what is left is the sweep's.
func (s *Service) deleteEmojiFiles(ctx context.Context, fileID, stillFileID string) {
	ids := []string{fileID}
	if stillFileID != "" {
		ids = append(ids, stillFileID)
	}
	if err := s.files.DeleteFiles(ctx, ids); err != nil {
		slog.Default().Warn("could not delete a custom emoji's files", "err", err)
	}
}

// publishCustomEmojiChanged tells every person that the list changed, on
// their own topic, as there is no topic the whole server hears. Called
// after the commit.
func (s *Service) publishCustomEmojiChanged(ctx context.Context) {
	people, err := s.everyone.ActivePersonIDs(ctx)
	if err != nil {
		slog.Default().Warn("could not list people for a custom emoji event", "err", err)
		return
	}
	ev := events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_CustomEmojiChanged{CustomEmojiChanged: &realtimev1.CustomEmojiChanged{}},
	})
	for _, id := range people {
		s.bus.Publish(events.UserTopic(id), ev)
	}
}

func customEmojiProto(row dbgen.CustomEmoji, authors map[string]*chatv1.MessageAuthor, mayRemove bool) *chatv1.CustomEmoji {
	emoji := &chatv1.CustomEmoji{
		Id: row.ID, Name: row.Name, FileId: row.FileID,
		AddedBy: authorOrUnknown(authors, row.CreatedBy), CreatedAt: timestamppb.New(row.CreatedAt),
		StillFileId: row.FileID, MayRemove: mayRemove,
	}
	if row.StillFileID != nil {
		emoji.StillFileId = *row.StillFileID
	}
	return emoji
}
