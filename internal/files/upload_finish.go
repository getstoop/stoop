package files

import (
	"context"
	"errors"
	"fmt"
	"io"

	"github.com/jackc/pgx/v5"

	"github.com/getstoop/stoop/internal/blob"
	"github.com/getstoop/stoop/internal/dbgen"
)

// errUploadGone is finishing an upload whose row is no longer there: it
// was cancelled, reaped or swept.
var errUploadGone = errors.New("the upload is gone")

// finishUpload turns a pending upload whose blob holds every declared
// byte into an ordinary attachment: the row storeAttachment would have
// written for the same bytes, and the thumbnail job when the image wants
// one. It reads the blob's head only; the hash is the running one. The
// caller holds the upload's lock and drops the entry afterwards.
func (s *Service) finishUpload(ctx context.Context, file dbgen.File, state *uploadState) (dbgen.File, error) {
	// A client that leaves now must not strand a whole file as pending.
	ctx = context.WithoutCancel(ctx)
	if err := s.ensureUploadHash(ctx, state, file.StorageKey, file.Size); err != nil {
		return dbgen.File{}, err
	}
	var clip clipFields
	if file.Clip != nil {
		clip.kind = *file.Clip
	}
	reader := &blobReader{ctx: ctx, store: s.store, key: file.StorageKey}
	shape, err := inspectAttachment(reader, clip)
	_ = reader.Close()
	if err != nil {
		return dbgen.File{}, err
	}
	ready, err := s.q.FinishUpload(ctx, dbgen.FinishUploadParams{
		ID: file.ID, ContentType: shape.contentType, Sha256: state.hasher.Sum(nil),
		Width: shape.width, Height: shape.height,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.File{}, errUploadGone
	}
	if err != nil {
		return dbgen.File{}, fmt.Errorf("finish upload: %w", err)
	}
	if shape.thumbnail {
		s.queueThumbnail(ctx, ready.ID)
	}
	return ready, nil
}

// blobReader reads a blob through the store's port as an io.ReadSeeker,
// which measuring an image needs. A seek reopens the blob at the new
// offset on the next read.
type blobReader struct {
	ctx    context.Context // lives for one finishUpload call
	store  blob.Store
	key    string
	offset int64
	open   io.ReadCloser
}

func (reader *blobReader) Read(buffer []byte) (int, error) {
	if reader.open == nil {
		open, _, err := reader.store.OpenRange(reader.ctx, reader.key, reader.offset, -1)
		if err != nil {
			return 0, err
		}
		reader.open = open
	}
	count, err := reader.open.Read(buffer)
	reader.offset += int64(count)
	return count, err
}

func (reader *blobReader) Seek(offset int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		offset += reader.offset
	default:
		return 0, errors.New("blob reader: seek from the end is not supported")
	}
	if offset < 0 {
		return 0, errors.New("blob reader: seek before the start")
	}
	if offset != reader.offset {
		_ = reader.Close()
		reader.offset = offset
	}
	return offset, nil
}

func (reader *blobReader) Close() error {
	if reader.open == nil {
		return nil
	}
	err := reader.open.Close()
	reader.open = nil
	return err
}
