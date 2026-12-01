package files_test

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"

	filesv1 "github.com/getstoop/stoop/gen/stoop/files/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/files"
)

// fakeInstanceIcon is the server icon port: the pointer the instance
// module would keep.
type fakeInstanceIcon struct{ current string }

func (f *fakeInstanceIcon) InstanceIcon(context.Context) (string, error) { return f.current, nil }

func (f *fakeInstanceIcon) SetInstanceIcon(_ context.Context, fileID string) (string, error) {
	previous := f.current
	f.current = fileID
	return previous, nil
}

func asAdmin(userID string) context.Context {
	return authctx.WithIdentity(context.Background(), authctx.Identity{UserID: userID, Role: authctx.RoleAdmin})
}

func (f *fixture) uploadInstanceIcon(ctx context.Context, data []byte) (string, error) {
	res, err := f.svc.UploadInstanceIcon(ctx, connect.NewRequest(&filesv1.UploadInstanceIconRequest{Data: data}))
	if err != nil {
		return "", err
	}
	return res.Msg.FileId, nil
}

func (f *fixture) removeInstanceIcon(ctx context.Context) error {
	_, err := f.svc.RemoveInstanceIcon(ctx, connect.NewRequest(&filesv1.RemoveInstanceIconRequest{}))
	return err
}

// Only someone who may change the server's settings sets its icon, and a
// refused request changes nothing.
func TestInstanceIconAuthorisation(t *testing.T) {
	fix := setup(t)
	fix.instance.current = uuid.NewString()
	before := fix.instance.current
	for name, who := range map[string]context.Context{
		"a member":        as(fix.member),
		"a space's owner": as(fix.owner),
		"nobody at all":   context.Background(),
	} {
		_, err := fix.uploadInstanceIcon(who, pngBytes(t, 64, 64))
		apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, name+" uploading")
		apierrtest.ExpectCode(t, fix.removeInstanceIcon(who), connect.CodePermissionDenied, name+" removing")
	}
	if entries, _ := os.ReadDir(filepath.Join(fix.store.Root(), "instance_icon")); len(entries) != 0 {
		t.Error("a denied upload wrote a blob")
	}
	if len(fix.queue.jobs) != 0 {
		t.Errorf("denied uploads queued %d jobs", len(fix.queue.jobs))
	}
	if fix.instance.current != before {
		t.Error("a denied removal cleared the icon")
	}
}

// The same refusals as a space icon, made in the request.
func TestInstanceIconRejectsBadInput(t *testing.T) {
	fix := setup(t)
	for name, data := range map[string][]byte{
		"text renamed png": []byte("just some text\n"),
		"oversize":         append(pngBytes(t, 4, 4), make([]byte, files.MaxImageBytes)...),
		"empty":            nil,
	} {
		_, err := fix.uploadInstanceIcon(asAdmin(fix.other), data)
		apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, name)
	}
	if entries, _ := os.ReadDir(filepath.Join(fix.store.Root(), "instance_icon")); len(entries) != 0 {
		t.Errorf("rejected uploads left %d blobs behind", len(entries))
	}
	if len(fix.queue.jobs) != 0 {
		t.Errorf("rejected uploads queued %d jobs", len(fix.queue.jobs))
	}
}

// An upload becomes the icon only when the job has normalised it; from
// then it is served to anyone, and nothing else is.
func TestInstanceIconIsServedWithoutASession(t *testing.T) {
	fix := setup(t)
	id, err := fix.uploadInstanceIcon(asAdmin(fix.other), pngBytes(t, 700, 100))
	if err != nil {
		t.Fatal(err)
	}
	if job := fix.queue.jobs[0]; job.kind != files.NormaliseImageKind || job.lane != "instance_icon" || job.args != (files.NormaliseImageArgs{FileID: id}) {
		t.Errorf("queued %+v, want the server icon's lane", job)
	}

	// Pending: not the icon yet, and not a file to anyone.
	if fix.instance.current != "" {
		t.Errorf("the icon was set to %q before the job ran", fix.instance.current)
	}
	if got := fix.get(t, id, "").StatusCode; got != http.StatusUnauthorized {
		t.Errorf("signed out, a pending upload: %d, want 401", got)
	}
	if got := fix.get(t, id, "admin").StatusCode; got != http.StatusNotFound {
		t.Errorf("signed in, a pending upload: %d, want 404", got)
	}

	fix.performImage(t)
	if fix.instance.current != id {
		t.Fatalf("port not told about the new icon (%q)", fix.instance.current)
	}
	for _, user := range []string{"", "other", "member", "admin"} {
		expectServedPNG(t, fix.get(t, id, user), files.SpaceIconSize)
	}
	if got := fix.fetch(t, http.MethodHead, id, "").StatusCode; got != http.StatusOK {
		t.Errorf("signed out, HEAD: %d", got)
	}
	// Another spelling of the id is the same file, as it is signed in.
	for name, spelling := range map[string]string{
		"upper case": strings.ToUpper(id),
		"no hyphens": strings.ReplaceAll(id, "-", ""),
	} {
		for _, user := range []string{"", "member"} {
			if got := fix.get(t, spelling, user).StatusCode; got != http.StatusOK {
				t.Errorf("as %q, the id in %s: %d, want 200", user, name, got)
			}
		}
	}
	// An invite code on the request changes nothing: the icon needs none.
	fix.spaces.invite = "goodcode"
	for _, code := range []string{"goodcode", "badcode"} {
		expectServedPNG(t, fix.getWithInvite(t, id, code), files.SpaceIconSize)
	}

	// Signed out, every other file reads as it always has: a plain 401,
	// whether or not there is such a file.
	avatar, _ := fix.fileRow(t, "avatar", 0)
	attachment, _ := fix.fileRow(t, "attachment", 0)
	spaceIcon, _ := fix.fileRow(t, "space_icon", 0)
	// A row of the right kind that is not the icon in force.
	stale, _ := fix.fileRow(t, "instance_icon", 0)
	for name, other := range map[string]string{
		"an avatar":            avatar,
		"an attachment":        attachment,
		"a space icon":         spaceIcon,
		"an icon not in force": stale,
		"an unknown id":        uuid.NewString(),
		"a malformed id":       "not-a-uuid",
	} {
		if got := fix.get(t, other, "").StatusCode; got != http.StatusUnauthorized {
			t.Errorf("signed out, %s: %d, want 401", name, got)
		}
	}
	// Signed in, an icon that is not in force is refused too.
	if got := fix.get(t, stale, "admin").StatusCode; got != http.StatusForbidden {
		t.Errorf("signed in, an icon not in force: %d, want 403", got)
	}

	// A pointer at a file of another kind serves nothing signed out.
	fix.instance.current = avatar
	if got := fix.get(t, avatar, "").StatusCode; got != http.StatusUnauthorized {
		t.Errorf("signed out, an avatar named as the icon: %d, want 401", got)
	}
}

// Replacing deletes the old file once the job has run, removing deletes
// it at once, and either way its id stops being served.
func TestInstanceIconReplaceAndRemove(t *testing.T) {
	fix := setup(t)
	admin := asAdmin(fix.other)
	first, err := fix.uploadInstanceIcon(admin, pngBytes(t, 64, 64))
	if err != nil {
		t.Fatal(err)
	}
	fix.performImage(t)

	second, err := fix.uploadInstanceIcon(admin, pngBytes(t, 50, 50))
	if err != nil {
		t.Fatal(err)
	}
	if second == first {
		t.Fatal("expected a new file id")
	}
	if fix.instance.current != first || !fix.blobExists(t, "instance_icon/"+first) {
		t.Error("the old icon went before the job ran")
	}
	expectServedPNG(t, fix.get(t, first, ""), files.SpaceIconSize)
	fix.performImage(t)
	if fix.instance.current != second {
		t.Fatalf("icon = %q, want the second upload", fix.instance.current)
	}
	if fix.rowExists(t, first) || fix.blobExists(t, "instance_icon/"+first) {
		t.Error("the replaced icon's file is still there")
	}
	if got := fix.get(t, first, "").StatusCode; got != http.StatusUnauthorized {
		t.Errorf("signed out, the replaced icon: %d, want 401", got)
	}
	expectServedPNG(t, fix.get(t, second, ""), files.SpaceIconSize)

	if err := fix.removeInstanceIcon(admin); err != nil {
		t.Fatal(err)
	}
	if fix.instance.current != "" {
		t.Errorf("after removing, icon = %q", fix.instance.current)
	}
	if fix.rowExists(t, second) || fix.blobExists(t, "instance_icon/"+second) {
		t.Error("the removed icon's file is still there")
	}
	if got := fix.get(t, second, "").StatusCode; got != http.StatusUnauthorized {
		t.Errorf("signed out, the removed icon: %d, want 401", got)
	}
	// Nothing to remove is not an error.
	if err := fix.removeInstanceIcon(admin); err != nil {
		t.Errorf("removing with no icon: %v", err)
	}
}

// The sweep keeps the icon in force however old it is, and takes one
// nothing points at.
func TestSweepKeepsTheInstanceIcon(t *testing.T) {
	fix := setup(t)
	fix.spaces.referenced = map[string]bool{}
	current, currentKey := fix.fileRow(t, "instance_icon", 48*time.Hour)
	orphan, orphanKey := fix.fileRow(t, "instance_icon", 48*time.Hour)
	fix.instance.current = current
	if _, err := fix.svc.Sweep(context.Background()); err != nil {
		t.Fatal(err)
	}
	if !fix.rowExists(t, current) || !fix.blobExists(t, currentKey) {
		t.Error("the sweep took the icon in force")
	}
	if fix.rowExists(t, orphan) || fix.blobExists(t, orphanKey) {
		t.Error("the sweep left an icon nothing points at")
	}
}

// Without the port there is no server icon.
func TestInstanceIconWithoutThePort(t *testing.T) {
	fix := setup(t)
	fix.instance = nil
	fix.svc = newService(fix, fix.avatars)
	_, err := fix.uploadInstanceIcon(asAdmin(fix.other), pngBytes(t, 64, 64))
	apierrtest.ExpectCode(t, err, connect.CodeUnavailable, "upload")
	apierrtest.ExpectCode(t, fix.removeInstanceIcon(asAdmin(fix.other)), connect.CodeUnavailable, "remove")
	icon, _ := fix.fileRow(t, "instance_icon", 0)
	if got := fix.get(t, icon, "").StatusCode; got != http.StatusUnauthorized {
		t.Errorf("signed out: %d, want 401", got)
	}
}
