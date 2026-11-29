package files

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
)

// MaxMultipartBytes bounds a file sent as one request to POST
// /files/upload, whatever the operator's cap: a tunnel refuses a larger
// request body (Cloudflare Tunnel on the free plan stops at 100 MB). A
// bigger file goes in parts (uploads.go), which no such limit reaches.
const MaxMultipartBytes = 100 << 20

const (
	maxNameRunes = 200
	// Form parsing keeps this much in memory; the rest of a part spools to
	// a temp file, so a 100 MB upload doesn't sit in RAM.
	multipartMemory = 1 << 20
	// Room for the multipart framing, the channel_id field and a clip's
	// fields (clip.go) on top of the file itself.
	multipartOverhead = 64 << 10
)

// UploadHandler serves POST /files/upload: a multipart form with a
// channel_id field, one file part and, for a clip, its optional fields
// (clip.go). See docs/architecture/files.md → Two upload paths, for one
// reason.
func (s *Service) UploadHandler() http.Handler {
	return http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodPost {
			writer.Header().Set("Allow", "POST")
			writeError(writer, http.StatusMethodNotAllowed, "method not allowed")
			return
		}
		identity, err := s.sessions.VerifyRequest(request.Context(), request.Header)
		if err != nil && !errors.Is(err, authctx.ErrNoSession) {
			s.log.Error("verify credential for an upload", "err", err)
			writeError(writer, http.StatusServiceUnavailable, unverifiedMessage)
			return
		}
		if err != nil {
			writeError(writer, http.StatusUnauthorized, "authentication required")
			return
		}
		// Taken before the body is read, so refused callers spool nothing.
		if !s.inflight.acquire(identity.UserID) {
			writeError(writer, http.StatusTooManyRequests, tooManyUploadsMessage)
			return
		}
		defer s.inflight.release(identity.UserID)
		ctx := authctx.WithIdentity(request.Context(), identity)
		// The operator's per-file cap, or this request's own where lower.
		limit, err := s.maxMultipartBytes(ctx)
		if err != nil {
			s.log.Error("read upload limit", "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}
		// A request that says it is too long is refused before a byte of
		// it is read, so a client sending a large file whole learns at
		// once and nothing is spooled. One that gives no length is cut
		// off by the reader below.
		if request.ContentLength > limit+multipartOverhead {
			writeError(writer, http.StatusRequestEntityTooLarge, tooLargeMessage(limit))
			return
		}
		control := http.NewResponseController(writer)
		body := request.Body
		if s.uploadIdle > 0 {
			body = idleBody{ReadCloser: request.Body, control: control, idle: s.uploadIdle}
		}
		request.Body = http.MaxBytesReader(writer, body, limit+multipartOverhead)
		if err := request.ParseMultipartForm(multipartMemory); err != nil {
			var tooBig *http.MaxBytesError
			switch {
			case errors.As(err, &tooBig):
				writeError(writer, http.StatusRequestEntityTooLarge, tooLargeMessage(limit))
			case errors.Is(err, os.ErrDeadlineExceeded):
				writeError(writer, http.StatusRequestTimeout, "the upload stopped arriving; try again")
			default:
				writeError(writer, http.StatusBadRequest, "expected a multipart form")
			}
			return
		}
		// The body is in; nothing below waits on the client.
		_ = control.SetReadDeadline(time.Time{})
		defer func() { _ = request.MultipartForm.RemoveAll() }()

		channelID := request.FormValue("channel_id")
		if _, err := uuid.Parse(channelID); err != nil {
			writeError(writer, http.StatusBadRequest, "channel_id is required")
			return
		}
		clip, err := parseClipFields(request.FormValue)
		if err != nil {
			writeError(writer, http.StatusBadRequest, err.Error())
			return
		}
		spaceID, private, ok := s.channelToPostIn(ctx, writer, identity, channelID)
		if !ok {
			return
		}

		part, header, err := request.FormFile("file")
		if err != nil {
			writeError(writer, http.StatusBadRequest, "expected a file part named \"file\"")
			return
		}
		defer part.Close() //nolint:errcheck // read-only handle
		if header.Size <= 0 {
			writeError(writer, http.StatusBadRequest, "the file is empty")
			return
		}
		if header.Size > limit {
			writeError(writer, http.StatusRequestEntityTooLarge, tooLargeMessage(limit))
			return
		}
		if err := s.checkQuota(ctx, header.Size); err != nil {
			if writeStorageFull(writer, err) {
				return
			}
			s.log.Error("check quota", "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
			return
		}

		privateChannelID := ""
		if private {
			privateChannelID = channelID
		}
		// A client whose form encodes the part's filename (the phone's
		// percent-encodes it) sends the real name beside it.
		filename := header.Filename
		if named := request.FormValue("name"); strings.TrimSpace(named) != "" {
			filename = named
		}
		info, err := s.storeAttachment(request, identity.UserID, spaceID, privateChannelID, part, header.Size, filename, clip)
		if err != nil {
			if writeStorageFull(writer, err) {
				return
			}
			s.log.Error("store attachment", "err", err)
			writeError(writer, http.StatusInternalServerError, "could not store the file")
			return
		}
		writer.Header().Set("Content-Type", "application/json")
		writer.WriteHeader(http.StatusCreated)
		_ = json.NewEncoder(writer).Encode(uploadResponse{
			ID: info.ID, Name: info.Name, ContentType: info.ContentType, Size: info.Size,
		})
	})
}

// channelToPostIn answers where an upload for the channel belongs: its
// space ("" for a direct message) and whether it is private. When the
// caller may not post there it writes the refusal and reports false.
func (s *Service) channelToPostIn(ctx context.Context, writer http.ResponseWriter, identity authctx.Identity, channelID string) (spaceID string, private, ok bool) {
	// Membership, the credential's bounds and an announcement channel
	// are chat's answer; the
	// grant is checked here, since the handler isn't a Connect call.
	spaceID, private, err := s.spaces.ChannelSpaceToPostIn(ctx, identity.UserID, channelID)
	if err != nil {
		var cerr *connect.Error
		switch {
		case connect.CodeOf(err) == connect.CodeNotFound:
			writeError(writer, http.StatusNotFound, "channel not found")
		case errors.As(err, &cerr) && cerr.Code() == connect.CodePermissionDenied:
			writeError(writer, http.StatusForbidden, cerr.Message())
		default:
			s.log.Error("resolve channel", "channel_id", channelID, "err", err)
			writeError(writer, http.StatusInternalServerError, "internal error")
		}
		return "", false, false
	}
	action := authctx.MessagesPost
	if spaceID == "" {
		action = authctx.DMsPost
	}
	if !authctx.CoversChannel(ctx, action, spaceID, channelID) {
		writeError(writer, http.StatusForbidden, authctx.Refusal(ctx, action).Error())
		return "", false, false
	}
	return spaceID, private, true
}

type uploadResponse struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	ContentType string `json:"contentType"`
	Size        int64  `json:"size"`
}

func tooLargeMessage(limit int64) string {
	return fmt.Sprintf("file must be %s or smaller", capText(limit))
}

// capText words a per-file cap in the binary units the admin page sets
// it in: "100 MB" for whole megabytes, "2 GB" for whole gigabytes, and
// otherwise as a file's size is shown ("1.5 MB", "512 KB"). The web app
// words it the same way (core/attachments.ts capText).
func capText(limit int64) string {
	const kilobyte, megabyte, gigabyte = 1 << 10, 1 << 20, 1 << 30
	switch {
	case limit >= gigabyte && limit%gigabyte == 0:
		return fmt.Sprintf("%d GB", limit/gigabyte)
	case limit%megabyte == 0:
		return fmt.Sprintf("%d MB", limit/megabyte)
	case limit >= gigabyte:
		return fmt.Sprintf("%.1f GB", float64(limit)/gigabyte)
	case limit >= megabyte:
		return fmt.Sprintf("%.1f MB", float64(limit)/megabyte)
	case limit >= 10*kilobyte:
		return fmt.Sprintf("%.0f KB", float64(limit)/kilobyte)
	case limit >= kilobyte:
		return fmt.Sprintf("%.1f KB", float64(limit)/kilobyte)
	default:
		return fmt.Sprintf("%d B", limit)
	}
}

// unverifiedMessage answers a request whose credential could not be
// checked, which is not the same as having none.
const unverifiedMessage = "the server can't check your sign-in right now; try again in a moment"

func writeError(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// writeStorageFull answers 507 when err is ErrStorageFull and reports
// whether it did.
func writeStorageFull(writer http.ResponseWriter, err error) bool {
	if !errors.Is(err, ErrStorageFull) {
		return false
	}
	writeError(writer, http.StatusInsufficientStorage, "the server's "+err.Error())
	return true
}

// storeAttachment sniffs the first bytes for the content type (a voice
// clip's MP4 is audio, clip.go), measures an image from its header, then streams the whole part into the blob
// store while hashing it. An image that won't measure is stored all the
// same, with no size; one worth a thumbnail has the job queued.
func (s *Service) storeAttachment(request *http.Request, ownerID, spaceID, privateChannelID string, part io.ReadSeeker, size int64, filename string, clip clipFields) (Info, error) {
	ctx := request.Context()
	shape, err := inspectAttachment(part, clip)
	if err != nil {
		return Info{}, err
	}
	contentType, width, height := shape.contentType, shape.width, shape.height
	if _, err := part.Seek(0, io.SeekStart); err != nil {
		return Info{}, fmt.Errorf("rewind: %w", err)
	}

	// A direct message has no space; the file's row says so.
	var space *string
	if spaceID != "" {
		space = &spaceID
	}
	// A private channel's file says which, so only its people are served.
	var privateChannel *string
	if privateChannelID != "" {
		privateChannel = &privateChannelID
	}
	clipKind, durationMs, waveform := clip.columns()
	hasher := sha256.New()
	file, err := s.storeFile(ctx, KindAttachment, io.TeeReader(part, hasher), size, contentType, func(id, key string) (dbgen.File, error) {
		return s.recordFile(ctx, dbgen.CreateFileParams{
			ID: id, Kind: string(KindAttachment), OwnerID: ownerID, SpaceID: space,
			ContentType: contentType, Size: size, Sha256: hasher.Sum(nil), StorageKey: key,
			Name: sanitizeFilename(filename), PrivateChannelID: privateChannel,
			Width: width, Height: height,
			Clip: clipKind, DurationMs: durationMs, Waveform: waveform,
		})
	})
	if err != nil {
		return Info{}, err
	}
	if shape.thumbnail {
		s.queueThumbnail(ctx, file.ID)
	}
	return toInfo(file), nil
}

// attachmentShape is what an attachment's bytes say about it.
type attachmentShape struct {
	contentType string
	// width and height are nil for anything but an image that measured.
	width, height *int32
	// thumbnail: the image is worth the thumbnail_attachment job.
	thumbnail bool
}

// inspectAttachment sniffs the first 512 bytes of file for the content
// type (a voice clip's MP4 is audio, clip.go) and measures an image from
// its header. It reads from the start of file and leaves the offset
// wherever it stopped.
func inspectAttachment(file io.ReadSeeker, clip clipFields) (attachmentShape, error) {
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return attachmentShape{}, fmt.Errorf("rewind: %w", err)
	}
	head := make([]byte, 512)
	headLength, err := io.ReadFull(file, head)
	if err != nil && !errors.Is(err, io.ErrUnexpectedEOF) && !errors.Is(err, io.EOF) {
		return attachmentShape{}, fmt.Errorf("read head: %w", err)
	}
	head = head[:headLength]
	shape := attachmentShape{contentType: clip.contentType(sniffContentType(head))}
	if width, height, ok := measureImage(file, shape.contentType); ok {
		shape.width, shape.height = &width, &height
		shape.thumbnail = wantsThumbnail(shape.contentType, head, int(width), int(height))
	}
	return shape, nil
}

// sanitizeFilename keeps a display name that is safe to render and to
// offer as a download: the base name only (either separator), no control
// characters, trimmed, capped, never empty.
func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = path.Base(name)
	name = strings.Map(func(r rune) rune {
		if r == utf8.RuneError || unicode.IsControl(r) {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if name == "." || name == ".." || name == "/" {
		name = ""
	}
	if utf8.RuneCountInString(name) > maxNameRunes {
		name = string([]rune(name)[:maxNameRunes])
	}
	if name == "" {
		return "file"
	}
	return name
}
