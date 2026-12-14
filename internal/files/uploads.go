package files

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/blob"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/rowid"
)

// Chunked uploads: a file sent as a run of parts into one pending
// attachment, which resumes from the last byte kept. See
// docs/architecture/files.md → Chunked uploads.

const (
	// UploadPartBytes is the most one part may carry. Clients read it from
	// GetInstanceStatus.upload_part_bytes.
	UploadPartBytes = 16 << 20
	// MaxUnfinishedUploads bounds one account's uploads still arriving:
	// the number of files one message carries.
	MaxUnfinishedUploads = 10
	// createUploadBytes bounds the JSON that starts an upload.
	createUploadBytes = 16 << 10
	// cancelWait is how long a cancel waits for a part still being
	// written, which ends when its client goes away.
	cancelWait = 10 * time.Second
)

var tooManyUnfinishedMessage = fmt.Sprintf("at most %d unfinished uploads at a time; wait for one to finish", MaxUnfinishedUploads)

// createUploadRequest is the body of POST /files/uploads. The clip
// fields are the multipart form's (clip.go), durationMs as a number.
type createUploadRequest struct {
	ChannelID  string `json:"channelId"`
	Name       string `json:"name"`
	Size       int64  `json:"size"`
	Clip       string `json:"clip"`
	DurationMs *int64 `json:"durationMs"`
	Waveform   string `json:"waveform"`
}

func (body createUploadRequest) clipFields() (clipFields, error) {
	return parseClipFields(func(field string) string {
		switch field {
		case "clip":
			return body.Clip
		case "duration_ms":
			if body.DurationMs != nil {
				return strconv.FormatInt(*body.DurationMs, 10)
			}
		case "waveform":
			return body.Waveform
		}
		return ""
	})
}

// uploadProgress answers a part, a status request and every 409.
type uploadProgress struct {
	Error    string          `json:"error,omitempty"`
	Received int64           `json:"received"`
	Size     int64           `json:"size,omitempty"`
	File     *uploadResponse `json:"file,omitempty"`
}

func writeJSON(writer http.ResponseWriter, status int, body any) {
	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(body)
}

func toUploadResponse(file dbgen.File) uploadResponse {
	return uploadResponse{ID: file.ID, Name: file.Name, ContentType: file.ContentType, Size: file.Size}
}

// uploadCaller verifies the request's credential, or writes the refusal
// and reports false.
func (s *Service) uploadCaller(writer http.ResponseWriter, request *http.Request) (authctx.Identity, bool) {
	identity, err := s.sessions.VerifyRequest(request.Context(), request.Header)
	if errors.Is(err, authctx.ErrEmailRequired) {
		writeEmailRequired(writer)
		return authctx.Identity{}, false
	}
	if err != nil && !errors.Is(err, authctx.ErrNoSession) {
		s.log.Error("verify credential for an upload", "err", err)
		writeError(writer, http.StatusServiceUnavailable, unverifiedMessage)
		return authctx.Identity{}, false
	}
	if err != nil {
		writeError(writer, http.StatusUnauthorized, "authentication required")
		return authctx.Identity{}, false
	}
	return identity, true
}

// callersUpload looks up the attachment the path names, finished or not,
// if it is the caller's. Anything else is the same 404: the id is not a
// capability and says nothing about another account's uploads.
func (s *Service) callersUpload(writer http.ResponseWriter, request *http.Request, identity authctx.Identity) (dbgen.File, bool) {
	id := request.PathValue("id")
	if _, err := uuid.Parse(id); err != nil {
		writeError(writer, http.StatusNotFound, "upload not found")
		return dbgen.File{}, false
	}
	file, err := s.q.GetFile(request.Context(), id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		s.log.Error("look up upload", "file_id", id, "err", err)
		writeError(writer, http.StatusInternalServerError, "internal error")
		return dbgen.File{}, false
	}
	if err != nil || Kind(file.Kind) != KindAttachment || file.OwnerID != identity.UserID || file.ExpiredAt != nil {
		writeError(writer, http.StatusNotFound, "upload not found")
		return dbgen.File{}, false
	}
	if !s.mayContinueUpload(request.Context(), writer, identity, file) {
		return dbgen.File{}, false
	}
	return file, true
}

// mayContinueUpload asks again, at every part, status and cancel, what
// starting the upload asked: the caller is still in its place, and the
// credential's grant and bounds reach it. A private channel's upload
// names its channel and takes the whole check; a public one names only
// its space, so the grant and bounds are for the space and membership
// is the space's; a direct message's names neither, so only the grant.
func (s *Service) mayContinueUpload(ctx context.Context, writer http.ResponseWriter, identity authctx.Identity, file dbgen.File) bool {
	ctx = authctx.WithIdentity(ctx, identity)
	if file.PrivateChannelID != nil {
		_, _, ok := s.channelToPostIn(ctx, writer, identity, *file.PrivateChannelID)
		return ok
	}
	if file.SpaceID == nil {
		if !authctx.Covers(ctx, authctx.DMsPost) {
			writeError(writer, http.StatusForbidden, authctx.Refusal(ctx, authctx.DMsPost).Error())
			return false
		}
		return true
	}
	if !authctx.CoversSpace(ctx, authctx.MessagesPost, *file.SpaceID) {
		writeError(writer, http.StatusForbidden, authctx.Refusal(ctx, authctx.MessagesPost).Error())
		return false
	}
	spaces, err := s.spaces.ListSpaceIDs(ctx, identity.UserID)
	if err != nil {
		s.log.Error("check upload membership", "file_id", file.ID, "err", err)
		writeError(writer, http.StatusInternalServerError, "internal error")
		return false
	}
	if !slices.Contains(spaces, *file.SpaceID) {
		writeError(writer, http.StatusForbidden, "not a member of this space")
		return false
	}
	return true
}

// uploadReceived is how much of the upload the blob holds, and when it
// last grew: the row's creation until the first byte arrives.
func (s *Service) uploadReceived(ctx context.Context, file dbgen.File) (received int64, active time.Time, err error) {
	stat, err := s.store.Stat(ctx, file.StorageKey)
	if errors.Is(err, blob.ErrNotFound) {
		return 0, file.CreatedAt, nil
	}
	if err != nil {
		return 0, time.Time{}, fmt.Errorf("stat partial upload: %w", err)
	}
	return stat.Size, stat.ModTime, nil
}

// CreateUploadHandler serves POST /files/uploads: it reserves the
// declared size against the quota as a pending attachment and answers
// with its id.
func (s *Service) CreateUploadHandler() http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		identity, ok := s.uploadCaller(writer, request)
		if !ok {
			return
		}
		ctx := authctx.WithIdentity(request.Context(), identity)
		// The same idle limit as a part: a body that stops arriving ends.
		control := http.NewResponseController(writer)
		source := request.Body
		if s.uploadIdle > 0 {
			source = idleBody{ReadCloser: request.Body, control: control, idle: s.uploadIdle}
		}
		var body createUploadRequest
		if err := json.NewDecoder(http.MaxBytesReader(writer, source, createUploadBytes)).Decode(&body); err != nil {
			if errors.Is(err, os.ErrDeadlineExceeded) {
				writeError(writer, http.StatusRequestTimeout, "the upload stopped arriving; try again")
				return
			}
			writeError(writer, http.StatusBadRequest, "expected a JSON body")
			return
		}
		_ = control.SetReadDeadline(time.Time{})
		if _, err := uuid.Parse(body.ChannelID); err != nil {
			writeError(writer, http.StatusBadRequest, "channelId is required")
			return
		}
		clip, err := body.clipFields()
		if err != nil {
			writeError(writer, http.StatusBadRequest, err.Error())
			return
		}
		spaceID, private, ok := s.channelToPostIn(ctx, writer, identity, body.ChannelID)
		if !ok {
			return
		}
		limit, err := s.maxUploadBytes(ctx)
		if err != nil {
			s.log.Error("read upload limit", "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		if body.Size < 1 {
			writeError(writer, http.StatusBadRequest, "the file is empty")
			return
		}
		if body.Size > limit {
			writeError(writer, http.StatusRequestEntityTooLarge, tooLargeMessage(limit))
			return
		}

		id := rowid.New()
		params := dbgen.CreatePendingUploadParams{
			ID: id, OwnerID: identity.UserID, Size: body.Size,
			StorageKey: storageKey(KindAttachment, id), Name: sanitizeFilename(body.Name),
		}
		if spaceID != "" {
			params.SpaceID = &spaceID
		}
		if private {
			params.PrivateChannelID = &body.ChannelID
		}
		params.Clip, params.DurationMs, params.Waveform = clip.columns()

		// The count and the insert go together, so the limit holds against
		// requests racing each other.
		s.createUpload.Lock()
		defer s.createUpload.Unlock()
		// Entries whose upload another process removed go here, where the
		// map grows.
		s.uploads.prune(time.Now().Add(-reapUploadsIdle))
		unfinished, err := s.q.CountPendingUploads(ctx, identity.UserID)
		if err != nil {
			s.log.Error("count unfinished uploads", "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		if unfinished >= MaxUnfinishedUploads {
			writeError(writer, http.StatusTooManyRequests, tooManyUnfinishedMessage)
			return
		}
		file, err := s.insertUnderQuota(ctx, body.Size, func(queries *dbgen.Queries) (dbgen.File, error) {
			return queries.CreatePendingUpload(ctx, params)
		})
		if err != nil {
			if writeStorageFull(writer, err) {
				return
			}
			s.log.Error("create upload", "err", err)
			writeError(writer, http.StatusInternalServerError, "could not store the file")
			return
		}
		writeJSON(writer, http.StatusCreated, map[string]any{"id": file.ID, "received": 0})
	})
}

// UploadPartHandler serves PUT /files/uploads/{id}?offset=N: the raw
// body is appended to the upload's blob at offset, which must be the
// byte count the server holds. The part that completes the file finishes
// it and is answered as POST /files/upload answers.
func (s *Service) UploadPartHandler() http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		identity, ok := s.uploadCaller(writer, request)
		if !ok {
			return
		}
		file, ok := s.callersUpload(writer, request, identity)
		if !ok {
			return
		}
		if !file.Pending {
			writeJSON(writer, http.StatusConflict, uploadProgress{Error: "the upload has finished", Received: file.Size})
			return
		}
		// Taken before the body is read, as for POST /files/upload.
		if !s.inflight.acquire(identity.UserID) {
			writeError(writer, http.StatusTooManyRequests, tooManyUploadsMessage)
			return
		}
		defer s.inflight.release(identity.UserID)
		ctx := request.Context()

		offset, err := strconv.ParseInt(request.URL.Query().Get("offset"), 10, 64)
		if err != nil || offset < 0 {
			writeError(writer, http.StatusBadRequest, "offset is required")
			return
		}
		length := request.ContentLength
		switch {
		case length < 1:
			writeError(writer, http.StatusBadRequest, "a part needs a Content-Length of at least 1")
			return
		case length > UploadPartBytes:
			writeError(writer, http.StatusRequestEntityTooLarge, fmt.Sprintf("a part must be %d MB or smaller", UploadPartBytes>>20))
			return
		case offset+length > file.Size:
			writeError(writer, http.StatusBadRequest, "the part runs past the size the upload declared")
			return
		}

		state, ok := s.uploads.tryAcquire(file.ID)
		if !ok {
			s.writeUploadConflict(ctx, writer, file, "another request is writing this upload")
			return
		}
		finished := false
		defer func() { s.releaseUpload(file.ID, state, finished) }()
		// Asked again now that nothing else can change it: a cancel or a
		// finish may have won the lock first.
		current, err := s.q.GetFile(ctx, file.ID)
		if errors.Is(err, pgx.ErrNoRows) {
			finished = true // nothing left to remember
			writeError(writer, http.StatusNotFound, "upload not found")
			return
		}
		if err != nil {
			s.log.Error("look up upload", "file_id", file.ID, "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		file = current
		if !file.Pending {
			finished = true
			writeJSON(writer, http.StatusConflict, uploadProgress{Error: "the upload has finished", Received: file.Size})
			return
		}
		received, _, err := s.uploadReceived(ctx, file)
		if err != nil {
			s.log.Error("read upload progress", "file_id", file.ID, "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		if offset != received {
			writeJSON(writer, http.StatusConflict, uploadProgress{Error: "offset is not the byte count received", Received: received})
			return
		}
		if err := s.ensureUploadHash(ctx, state, file.StorageKey, received); err != nil {
			if ctx.Err() == nil {
				s.log.Error("hash a partial upload", "file_id", file.ID, "err", err)
			}
			writeError(writer, http.StatusInternalServerError, "could not store the file")
			return
		}

		control := http.NewResponseController(writer)
		body := request.Body
		if s.uploadIdle > 0 {
			body = idleBody{ReadCloser: request.Body, control: control, idle: s.uploadIdle}
		}
		part := &partBody{source: http.MaxBytesReader(writer, body, length), state: state}
		if err := s.store.WriteAt(ctx, file.StorageKey, offset, part, length); err != nil {
			// The read deadline stays: the server drains what is left of
			// the body before it answers, and a stalled one must not hold
			// that up.
			s.writePartFailure(writer, file, part, err)
			return
		}
		// The body is in; nothing below waits on the client.
		_ = control.SetReadDeadline(time.Time{})
		// What the disk holds, never what was sent.
		received, _, err = s.uploadReceived(ctx, file)
		if err != nil {
			s.log.Error("read upload progress", "file_id", file.ID, "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		if received != file.Size {
			writeJSON(writer, http.StatusOK, uploadProgress{Received: received})
			return
		}
		ready, err := s.finishUpload(ctx, file, state)
		if errors.Is(err, errUploadGone) {
			// Another process (the sweep, the reap job) took the row.
			finished = true
			writeError(writer, http.StatusNotFound, "upload not found")
			return
		}
		if err != nil {
			s.log.Error("finish upload", "file_id", file.ID, "err", err)
			writeError(writer, http.StatusInternalServerError, "could not store the file")
			return
		}
		finished = true
		writeJSON(writer, http.StatusCreated, toUploadResponse(ready))
	})
}

// releaseUpload gives the upload's lock back, forgetting the entry when
// the upload no longer needs one.
func (s *Service) releaseUpload(id string, state *uploadState, forget bool) {
	if forget {
		s.uploads.drop(id, state)
		return
	}
	s.uploads.release(state)
}

// writeUploadConflict answers 409 with the count the blob holds now, for
// a request that could not take the upload's lock.
func (s *Service) writeUploadConflict(ctx context.Context, writer http.ResponseWriter, file dbgen.File, message string) {
	received, _, err := s.uploadReceived(ctx, file)
	if err != nil {
		s.log.Error("read upload progress", "file_id", file.ID, "err", err)
		writeError(writer, http.StatusInternalServerError, "internal error")
		return
	}
	writeJSON(writer, http.StatusConflict, uploadProgress{Error: message, Received: received})
}

// writePartFailure answers a part WriteAt did not take whole. The bytes
// that reached the blob stay; the client asks for the count and carries
// on. Only a failure of the store is logged as one.
func (s *Service) writePartFailure(writer http.ResponseWriter, file dbgen.File, part *partBody, writeErr error) {
	var tooBig *http.MaxBytesError
	switch {
	case errors.Is(part.failed, os.ErrDeadlineExceeded):
		writeError(writer, http.StatusRequestTimeout, "the upload stopped arriving; try again")
	case errors.As(part.failed, &tooBig):
		writeError(writer, http.StatusRequestEntityTooLarge, "the part is longer than its Content-Length")
	case part.failed != nil, errors.Is(writeErr, blob.ErrSizeMismatch):
		writeError(writer, http.StatusBadRequest, "the part ended early; try again")
	default:
		s.log.Error("write upload part", "file_id", file.ID, "err", writeErr)
		writeError(writer, http.StatusInternalServerError, "could not store the file")
	}
}

// partBody is a part's body on its way to the blob: every byte read is
// fed to the upload's running hash, and a failed read is kept apart, so
// a client that went away is not taken for a failing disk.
type partBody struct {
	source io.Reader
	state  *uploadState
	failed error
}

func (part *partBody) Read(buffer []byte) (int, error) {
	count, err := part.source.Read(buffer)
	_, _ = part.state.hasher.Write(buffer[:count])
	part.state.hashed += int64(count)
	if err != nil && !errors.Is(err, io.EOF) {
		part.failed = err
	}
	return count, err
}

// UploadStatusHandler serves GET /files/uploads/{id}: how many bytes the
// server holds, and the file once it is finished, for a client that lost
// the answer to its last part.
func (s *Service) UploadStatusHandler() http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		identity, ok := s.uploadCaller(writer, request)
		if !ok {
			return
		}
		file, ok := s.callersUpload(writer, request, identity)
		if !ok {
			return
		}
		ctx := request.Context()
		received := file.Size
		if file.Pending {
			var err error
			if received, _, err = s.uploadReceived(ctx, file); err != nil {
				s.log.Error("read upload progress", "file_id", file.ID, "err", err)
				writeError(writer, http.StatusInternalServerError, "internal error")
				return
			}
			// Every byte is here but the row is not readied: the server
			// stopped between the two. Finish it now.
			if received == file.Size {
				var gone bool
				if file, gone = s.finishStranded(ctx, file); gone {
					writeError(writer, http.StatusNotFound, "upload not found")
					return
				}
			}
		}
		progress := uploadProgress{Received: received, Size: file.Size}
		if !file.Pending {
			answer := toUploadResponse(file)
			progress.File = &answer
		}
		writeJSON(writer, http.StatusOK, progress)
	})
}

// finishStranded finishes an upload whose blob is whole, unless a
// request holds it (the part that is finishing it). It returns the row
// as it now is, or gone when there is none any more; a failure is
// logged and leaves it pending.
func (s *Service) finishStranded(ctx context.Context, file dbgen.File) (current dbgen.File, gone bool) {
	state, ok := s.uploads.tryAcquire(file.ID)
	if !ok {
		return file, false
	}
	forget := false
	defer func() { s.releaseUpload(file.ID, state, forget) }()
	// Asked again under the lock: the part that held it a moment ago may
	// have finished the file, or a cancel removed it.
	current, err := s.q.GetFile(ctx, file.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		forget = true
		return dbgen.File{}, true
	}
	if err != nil {
		s.log.Error("look up upload", "file_id", file.ID, "err", err)
		return file, false
	}
	if !current.Pending {
		forget = true
		return current, false
	}
	ready, err := s.finishUpload(ctx, current, state)
	if errors.Is(err, errUploadGone) {
		// Another process (the sweep, the reap job) took the row.
		forget = true
		return dbgen.File{}, true
	}
	if err != nil {
		s.log.Error("finish upload", "file_id", file.ID, "err", err)
		return current, false
	}
	forget = true
	return ready, false
}

// CancelUploadHandler serves DELETE /files/uploads/{id}: the row and the
// bytes of an unfinished upload go at once. A finished file is 409: it
// is an attachment now, and the sweep's if nothing claims it.
func (s *Service) CancelUploadHandler() http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		identity, ok := s.uploadCaller(writer, request)
		if !ok {
			return
		}
		file, ok := s.callersUpload(writer, request, identity)
		if !ok {
			return
		}
		if !file.Pending {
			writeJSON(writer, http.StatusConflict, uploadProgress{Error: "the upload has finished", Received: file.Size})
			return
		}
		// The part the client just abandoned may still hold the lock.
		waitCtx, stop := context.WithTimeout(request.Context(), cancelWait)
		defer stop()
		state, err := s.uploads.acquire(waitCtx, file.ID)
		if err != nil {
			s.writeUploadConflict(request.Context(), writer, file, "another request is writing this upload")
			return
		}
		// A client that leaves right after asking still has it removed.
		ctx := context.WithoutCancel(request.Context())
		removed, err := s.removeUpload(ctx, file, state)
		switch {
		case err != nil:
			s.log.Error("cancel upload", "file_id", file.ID, "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
		case !removed:
			// Between the lookup and the lock it finished, or was removed.
			if _, err := s.q.GetFile(ctx, file.ID); errors.Is(err, pgx.ErrNoRows) {
				writeError(writer, http.StatusNotFound, "upload not found")
				return
			}
			writeJSON(writer, http.StatusConflict, uploadProgress{Error: "the upload has finished", Received: file.Size})
		default:
			writer.WriteHeader(http.StatusNoContent)
		}
	})
}

// removeUpload deletes an unfinished upload's row, then its blob, and
// forgets its entry. The caller holds the upload's lock, which this
// gives back. removed is false when the row was no longer a pending
// upload: finished, or already gone.
func (s *Service) removeUpload(ctx context.Context, file dbgen.File, state *uploadState) (removed bool, err error) {
	_, err = s.q.DeletePendingUpload(ctx, file.ID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		s.uploads.release(state)
		return false, fmt.Errorf("delete upload row: %w", err)
	}
	removed = err == nil
	if removed {
		if err := s.store.Delete(ctx, file.StorageKey); err != nil && !errors.Is(err, blob.ErrNotFound) {
			s.log.Warn("could not delete a cancelled upload's blob", "key", file.StorageKey, "err", err)
		}
	}
	s.uploads.drop(file.ID, state)
	return removed, nil
}
