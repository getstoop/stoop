// Package files owns uploaded files: the files table, the upload RPCs, and
// the GET /files/{id} download handler. Bytes live in a blob.Store — the
// only thing that touches storage — and the modules that display a file
// (auth for avatars, chat for space icons, instance for the server's icon)
// keep a pointer to the current
// one, set through the ports below. Nothing else knows where bytes live.
package files

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/blob"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/rowid"
)

// Kind is a file's purpose; it decides the size cap, the image treatment,
// and who may download it.
type Kind string

const (
	KindAvatar     Kind = "avatar"
	KindSpaceIcon  Kind = "space_icon"
	KindAttachment Kind = "attachment"
	// KindInstanceIcon is the server's own icon. The current one is
	// visible to anyone, signed in or not (instance_icon.go).
	KindInstanceIcon Kind = "instance_icon"
	// KindLinkPreview is a page's preview image, fetched and re-encoded by
	// the server for link unfurling. Visible to any signed-in user.
	KindLinkPreview Kind = "link_preview"
	// KindAttachmentThumbnail is an image attachment's smaller copy, made
	// by the thumbnail_attachment job. Visible to whoever sees the
	// original.
	KindAttachmentThumbnail Kind = "attachment_thumbnail"
	// KindEmoji is a custom emoji's image or its still, re-encoded in
	// the request that uploaded it (emoji.go). Visible to any signed-in
	// user.
	KindEmoji Kind = "emoji"
)

// DefaultMaxAttachmentBytes is the cap on one message attachment when the
// operator set none. It is a default and not a limit: their own number
// may be lower or higher, and nothing here bounds it. A file this large
// arrives in parts (uploads.go). See docs/self-hosting/storage.md.
const DefaultMaxAttachmentBytes = 500 << 20

// Avatars is files' port onto the auth module: the current avatar pointer.
type Avatars interface {
	// SetAvatar points the user at fileID ("" clears) and returns the id
	// it replaced ("" if none).
	SetAvatar(ctx context.Context, userID, fileID string) (previous string, err error)
	// IsBot reports whether the account is a bot, which is the only kind
	// an instance admin sets an avatar for.
	IsBot(ctx context.Context, userID string) (bool, error)
	// ReferencedFiles reports which of these ids are someone's current
	// avatar. For the sweep.
	ReferencedFiles(ctx context.Context, ids []string) ([]string, error)
}

// Spaces is files' port onto the chat module: icon pointers and the
// membership facts downloads are authorised against.
type Spaces interface {
	// RequireManageSpace fails (with a Connect error) unless the caller in
	// ctx may change the space's settings.
	RequireManageSpace(ctx context.Context, spaceID string) error
	// SetSpaceIcon points the space at fileID ("" clears), announces the
	// change to members, and returns the id it replaced ("" if none). It
	// asks nothing of the caller in ctx: the normalise_image job has no
	// identity, and RequireManageSpace was asked when the upload came in.
	SetSpaceIcon(ctx context.Context, spaceID, fileID string) (previous string, err error)
	// MayReadSpace reports whether the caller in ctx may read the space's
	// messages, and so its icon and attachments.
	MayReadSpace(ctx context.Context, spaceID string) (bool, error)
	// InviteShowsIcon reports whether code is a usable invite to the space
	// whose icon is fileID. The download rule for someone not signed in.
	InviteShowsIcon(ctx context.Context, code, fileID string) (bool, error)
	// ListSpaceIDs is used to tell a user's spaces about a new avatar.
	ListSpaceIDs(ctx context.Context, userID string) ([]string, error)
	// ChannelSpaceToPostIn returns the channel's space id ("" for a
	// direct message) and whether the channel is private, if the user in
	// ctx may post there; otherwise a Connect NotFound / PermissionDenied
	// error.
	ChannelSpaceToPostIn(ctx context.Context, userID, channelID string) (spaceID string, private bool, err error)
	// IsChannelMember reports whether the user may read the channel. The
	// download rule for a private channel's attachments.
	IsChannelMember(ctx context.Context, userID, channelID string) (bool, error)
	// IsAttachmentReadable reports whether the file is attached to a
	// message the user can read. The download rule for attachments that
	// have no space (direct messages).
	IsAttachmentReadable(ctx context.Context, userID, fileID string) (bool, error)
	// ReferencedFiles reports which of these ids chat still points at (an
	// attachment on a message, a preview image, a space icon). For the
	// sweep.
	ReferencedFiles(ctx context.Context, ids []string) ([]string, error)
	// PinnedFileIDs lists the files on pinned messages, which attachment
	// retention keeps.
	PinnedFileIDs(ctx context.Context) ([]string, error)
}

// Info is what other modules (chat, through its port) learn about a file.
type Info struct {
	ID      string
	Kind    Kind
	OwnerID string
	SpaceID string
	// PrivateChannelID: the private channel an attachment was uploaded
	// for; "" for any other file.
	PrivateChannelID string
	Name             string
	ContentType      string
	Size             int64
	// Expired: deleted by attachment retention; no bytes and no name.
	Expired bool
	// Pending: the file is not ready yet (an avatar or icon whose job
	// has not run, an upload still arriving). It is never served and
	// cannot be attached to a message.
	Pending bool
	// Width and Height: an image attachment's displayed size, measured at
	// upload; 0 when unknown.
	Width, Height int32
	// ThumbnailFileID: the attachment's thumbnail, once the job has made
	// one; "" otherwise.
	ThumbnailFileID string
	// Clip: ClipVoice, ClipCamera or ClipScreen for an attachment
	// recorded in the composer; "" otherwise. With DurationMs and
	// Waveform it is the sender's device's word, never checked.
	Clip string
	// DurationMs: a clip's length; 0 when unknown.
	DurationMs int32
	// Waveform: a voice clip's loudness, WaveformBars bytes; nil when
	// it has none.
	Waveform []byte
}

// SessionVerifier authenticates the download handler's plain HTTP requests
// (they don't pass through the Connect interceptor). Backed by auth.
type SessionVerifier interface {
	VerifyRequest(ctx context.Context, h http.Header) (authctx.Identity, error)
}

type Service struct {
	q        *dbgen.Queries
	pool     *pgxpool.Pool
	store    blob.Store
	bus      events.Bus
	avatars  Avatars
	spaces   Spaces
	sessions SessionVerifier
	policy   Policy
	// instanceIcon is nil until UseInstanceIcon (instance_icon.go).
	instanceIcon InstanceIcon
	grace        time.Duration
	inflight     *inflight
	// uploads is what this process remembers of chunked uploads still
	// arriving: a lock and a running hash each (upload_state.go).
	uploads *uploadStates
	// createUpload serialises starting a chunked upload (uploads.go).
	createUpload sync.Mutex
	// uploadIdle is how long an upload's body may send nothing.
	uploadIdle time.Duration
	// jobs is the queue SweepFiles and the image uploads enqueue on; nil
	// until UseJobs, and those refuse without it.
	jobs JobQueue
	// decodeSlot lets one image decode run at a time in this process,
	// whichever job or link preview asked for it (decodeOne).
	decodeSlot chan struct{}
	log        *slog.Logger
}

// JobQueue is the files module's port onto the job queue, wired in
// internal/app. The module enqueues only the kinds it performs: the file
// sweep, normalise_image for its avatar and icon uploads, and
// thumbnail_attachment for its image attachments.
type JobQueue interface {
	Enqueue(ctx context.Context, kind string, args any) (string, error)
	// EnqueueInLane queues kind in lane at sequence: one job per lane runs
	// at a time, in sequence order, so uploads for one target apply in
	// the order they arrived.
	EnqueueInLane(ctx context.Context, kind string, args any, lane string, sequence int64) (string, error)
}

// UseJobs wires the job queue.
func (s *Service) UseJobs(q JobQueue) { s.jobs = q }

func New(pool *pgxpool.Pool, store blob.Store, bus events.Bus, avatars Avatars, spaces Spaces, sessions SessionVerifier, log *slog.Logger) *Service {
	return &Service{
		q: dbgen.New(pool), pool: pool, store: store, bus: bus,
		avatars: avatars, spaces: spaces, sessions: sessions, log: log,
		grace: DefaultSweepGrace, inflight: newInflight(MaxInflightUploads),
		uploads:    newUploadStates(),
		uploadIdle: uploadIdle, decodeSlot: make(chan struct{}, 1),
	}
}

// decodeOne runs decode in the process's one decode slot, waiting for it
// no longer than ctx allows. The slot is given back however decode
// ends.
func (s *Service) decodeOne(ctx context.Context, decode func()) error {
	select {
	case s.decodeSlot <- struct{}{}:
	case <-ctx.Done():
		return fmt.Errorf("wait to decode: %w", ctx.Err())
	}
	defer func() { <-s.decodeSlot }()
	decode()
	return nil
}

// storageKey is the blob key for a file: {kind}/{id}, never a client name.
func storageKey(kind Kind, id string) string { return string(kind) + "/" + id }

func toInfo(f dbgen.File) Info {
	info := Info{
		ID: f.ID, Kind: Kind(f.Kind), OwnerID: f.OwnerID, Name: f.Name,
		ContentType: f.ContentType, Size: f.Size, Expired: f.ExpiredAt != nil,
		Pending: f.Pending,
	}
	if f.SpaceID != nil {
		info.SpaceID = *f.SpaceID
	}
	if f.PrivateChannelID != nil {
		info.PrivateChannelID = *f.PrivateChannelID
	}
	if f.Width != nil && f.Height != nil {
		info.Width, info.Height = *f.Width, *f.Height
	}
	if f.Clip != nil {
		info.Clip, info.Waveform = *f.Clip, f.Waveform
		if f.DurationMs != nil {
			info.DurationMs = *f.DurationMs
		}
	}
	return info
}

// GetFiles looks up files by id; unknown ids are simply absent. Exposed
// for chat's port, which verifies attachment claims with it.
func (s *Service) GetFiles(ctx context.Context, ids []string) ([]Info, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := s.q.GetFilesByIDs(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("get files: %w", err)
	}
	thumbnails, err := s.q.ListThumbnailsOf(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("get thumbnails: %w", err)
	}
	thumbnailOf := make(map[string]string, len(thumbnails))
	for _, thumbnail := range thumbnails {
		thumbnailOf[thumbnail.OriginalID] = thumbnail.ID
	}
	out := make([]Info, len(rows))
	for i, r := range rows {
		out[i] = toInfo(r)
		if !out[i].Expired {
			out[i].ThumbnailFileID = thumbnailOf[r.ID]
		}
	}
	return out, nil
}

// DeleteFiles removes rows and blobs, an attachment's thumbnail with it.
// Exposed for chat's port (a deleted message takes its attachments with
// it). A blob that can't be removed is
// logged and left for the GC sweep; the rows are gone regardless.
func (s *Service) DeleteFiles(ctx context.Context, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	rows, err := s.q.DeleteFilesByIDs(ctx, ids)
	if err != nil {
		return fmt.Errorf("delete files: %w", err)
	}
	for _, f := range rows {
		if err := s.store.Delete(ctx, f.StorageKey); err != nil && !errors.Is(err, blob.ErrNotFound) {
			s.log.Warn("could not delete blob", "key", f.StorageKey, "err", err)
		}
	}
	return nil
}

// storeFile writes a new file's blob, then its row through insert. A
// failed insert removes the blob again; ErrStorageFull passes through
// unwrapped.
func (s *Service) storeFile(ctx context.Context, kind Kind, body io.Reader, size int64, contentType string, insert func(id, key string) (dbgen.File, error)) (dbgen.File, error) {
	id := rowid.New()
	key := storageKey(kind, id)
	if err := s.store.Put(ctx, key, body, size, contentType); err != nil {
		return dbgen.File{}, fmt.Errorf("store blob: %w", err)
	}
	file, err := insert(id, key)
	if err != nil {
		if derr := s.store.Delete(ctx, key); derr != nil {
			s.log.Warn("orphan blob after failed insert", "key", key, "err", derr)
		}
		if errors.Is(err, ErrStorageFull) {
			return dbgen.File{}, err
		}
		return dbgen.File{}, fmt.Errorf("record file: %w", err)
	}
	return file, nil
}

// deleteFile removes a file's row, then its blob. key is the blob to
// remove even when the row delete fails; "" leaves that blob to the
// sweep. Failures are logged, not returned: the caller has already moved
// on.
func (s *Service) deleteFile(ctx context.Context, id, key string) {
	if id == "" {
		return
	}
	file, err := s.q.DeleteFile(ctx, id)
	if err != nil {
		s.log.Warn("could not delete file row", "file_id", id, "err", err)
		if key == "" {
			return
		}
	} else {
		key = file.StorageKey
	}
	if err := s.store.Delete(ctx, key); err != nil {
		s.log.Warn("could not delete blob", "key", key, "err", err)
	}
}
