package files

import (
	"context"
	"errors"
	"net/http"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	filesv1 "github.com/getstoop/stoop/gen/stoop/files/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
)

// The server's own icon: uploaded and normalised like a space icon, and
// the one kind served to someone not signed in without a code. See
// docs/architecture/files.md → Serving.

// instanceIconLane is the one lane every server icon upload queues in, so
// two uploads apply in the order they arrived.
const instanceIconLane = "instance_icon"

// InstanceIcon is files' port onto the instance module: the pointer to
// the server's current icon.
type InstanceIcon interface {
	// InstanceIcon is the current icon's file id, "" when there is none.
	InstanceIcon(ctx context.Context) (string, error)
	// SetInstanceIcon points the server at fileID ("" clears) and returns
	// the id it replaced ("" if none). It asks nothing of the caller in
	// ctx: the normalise_image job has no identity, and the request was
	// authorised when it came in.
	SetInstanceIcon(ctx context.Context, fileID string) (previous string, err error)
}

// UseInstanceIcon wires the server icon port. Without one the server has
// no icon: the two RPCs refuse and no file is served as it.
func (s *Service) UseInstanceIcon(p InstanceIcon) { s.instanceIcon = p }

var errNoInstanceIconPort = connect.NewError(connect.CodeUnavailable, errors.New("the server icon is not available"))

func (s *Service) UploadInstanceIcon(ctx context.Context, req *connect.Request[filesv1.UploadInstanceIconRequest]) (*connect.Response[filesv1.UploadInstanceIconResponse], error) {
	// Authorise before doing any image work or writing a blob.
	if err := apierr.RequireAction(ctx, authctx.InstanceSettingsManage); err != nil {
		return nil, err
	}
	if s.instanceIcon == nil {
		return nil, errNoInstanceIconPort
	}
	fileID, err := s.queueImage(ctx, KindInstanceIcon, authctx.UserID(ctx), nil, req.Msg.Data, NormaliseImageArgs{}, instanceIconLane)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&filesv1.UploadInstanceIconResponse{FileId: fileID}), nil
}

// RemoveInstanceIcon clears the pointer first and deletes the file after,
// the order the normalise_image job replaces one in.
func (s *Service) RemoveInstanceIcon(ctx context.Context, _ *connect.Request[filesv1.RemoveInstanceIconRequest]) (*connect.Response[filesv1.RemoveInstanceIconResponse], error) {
	if err := apierr.RequireAction(ctx, authctx.InstanceSettingsManage); err != nil {
		return nil, err
	}
	if s.instanceIcon == nil {
		return nil, errNoInstanceIconPort
	}
	previous, err := s.instanceIcon.SetInstanceIcon(ctx, "")
	if err != nil {
		return nil, err
	}
	s.deleteFile(ctx, previous, "")
	return connect.NewResponse(&filesv1.RemoveInstanceIconResponse{}), nil
}

// currentInstanceIcon is the server icon's file id, "" when there is none
// or no port is wired.
func (s *Service) currentInstanceIcon(ctx context.Context) (string, error) {
	if s.instanceIcon == nil {
		return "", nil
	}
	return s.instanceIcon.InstanceIcon(ctx)
}

// serveInstanceIcon serves the server's current icon to someone not signed
// in, and reports whether it answered. Only the id the instance module
// names now, and only a ready file of this kind: every other request is
// left to the caller's 401 without looking the file up, so the route says
// nothing about which files exist.
func (s *Service) serveInstanceIcon(w http.ResponseWriter, r *http.Request) bool {
	// Compared as ids, not as text: the signed-in path takes any spelling
	// of an id the database does, and this one must agree with it.
	id, err := uuid.Parse(r.PathValue("id"))
	if err != nil {
		return false
	}
	current, err := s.currentInstanceIcon(r.Context())
	if err != nil {
		s.log.Error("read the server icon for a download", "err", err)
		return false
	}
	if current == "" {
		return false
	}
	if currentID, err := uuid.Parse(current); err != nil || id != currentID {
		return false
	}
	file, err := s.q.GetFile(r.Context(), id.String())
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			s.log.Error("look up file", "file_id", id, "err", err)
		}
		return false
	}
	if file.Pending || Kind(file.Kind) != KindInstanceIcon {
		return false
	}
	s.serveBlob(w, r, file)
	return true
}
