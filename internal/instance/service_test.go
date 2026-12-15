package instance_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"connectrpc.com/connect"

	authv1 "github.com/getstoop/stoop/gen/stoop/auth/v1"
	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr/apierrtest"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/instance"
)

// fakeUsers is an in-memory UserAdmin.
type fakeUsers struct {
	users map[string]*instance.UserSummary
}

func newFakeUsers(specs ...instance.UserSummary) *fakeUsers {
	fake := &fakeUsers{users: map[string]*instance.UserSummary{}}
	for _, spec := range specs {
		summary := spec
		fake.users[summary.ID] = &summary
	}
	return fake
}
func (f *fakeUsers) CountUsers(context.Context) (int64, error) { return int64(len(f.users)), nil }
func (f *fakeUsers) CountActiveAdmins(context.Context) (int64, error) {
	var count int64
	for _, user := range f.users {
		if user.Role == authctx.RoleAdmin && user.Kind != authctx.KindBot && user.DeactivatedAt == nil {
			count++
		}
	}
	return count, nil
}
func (f *fakeUsers) ListUsers(context.Context) ([]instance.UserSummary, error) {
	out := []instance.UserSummary{}
	for _, user := range f.users {
		out = append(out, *user)
	}
	return out, nil
}
func (f *fakeUsers) ListAdmins(context.Context) ([]instance.AdminSummary, error) {
	out := []instance.AdminSummary{}
	for _, user := range f.users {
		if user.Role == authctx.RoleAdmin && user.Kind != authctx.KindBot && user.DeactivatedAt == nil {
			out = append(out, instance.AdminSummary{ID: user.ID, Username: user.Username, DisplayName: user.DisplayName, IsOwner: user.IsOwner})
		}
	}
	return out, nil
}
func (f *fakeUsers) SetUserRole(_ context.Context, id string, role authctx.Role) (instance.UserSummary, error) {
	user, ok := f.users[id]
	if !ok {
		return instance.UserSummary{}, errors.New("not found")
	}
	if role == authctx.RoleMember {
		if err := f.guardLastAdmin(user); err != nil {
			return instance.UserSummary{}, err
		}
	}
	user.Role = role
	return *user, nil
}

// guardLastAdmin mirrors auth's: the port refuses to remove the last
// active admin.
func (f *fakeUsers) guardLastAdmin(target *instance.UserSummary) error {
	if target.Role != authctx.RoleAdmin || target.DeactivatedAt != nil {
		return nil
	}
	if admins, _ := f.CountActiveAdmins(context.Background()); admins <= 1 {
		return connect.NewError(connect.CodeFailedPrecondition, errors.New("that's the last active admin; promote someone else first"))
	}
	return nil
}
func (f *fakeUsers) ResetUserPassword(_ context.Context, id string) (string, instance.UserSummary, error) {
	user, ok := f.users[id]
	if !ok {
		return "", instance.UserSummary{}, errors.New("not found")
	}
	return "temp-password", *user, nil
}
func (f *fakeUsers) SetUserActive(_ context.Context, id string, active bool) (instance.UserSummary, error) {
	user, ok := f.users[id]
	if !ok {
		return instance.UserSummary{}, errors.New("not found")
	}
	if active {
		user.DeactivatedAt = nil
	} else {
		if err := f.guardLastAdmin(user); err != nil {
			return instance.UserSummary{}, err
		}
		now := time.Now()
		user.DeactivatedAt = &now
	}
	return *user, nil
}

func as(id string, role authctx.Role) context.Context {
	return authctx.WithIdentity(context.Background(), authctx.Identity{UserID: id, Role: role})
}

func code(err error) connect.Code {
	var cerr *connect.Error
	if errors.As(err, &cerr) {
		return cerr.Code()
	}
	return 0
}

func TestStatusAndSettings(t *testing.T) {
	pool := dbtest.New(t)
	users := newFakeUsers()
	svc := instance.New(pool, users)
	ctx := context.Background()

	// Before seeding, the default policy is invite; needs_setup with no users.
	st, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if !st.Msg.NeedsSetup || st.Msg.RegistrationPolicy != instancev1.RegistrationPolicy_REGISTRATION_POLICY_INVITE {
		t.Errorf("fresh status = %+v", st.Msg)
	}

	// Seed from env ("open"), then seeding again with a different value is a no-op.
	if err := svc.Seed(ctx, instance.Defaults{RegistrationPolicy: instance.PolicyOpen}); err != nil {
		t.Fatal(err)
	}
	if err := svc.Seed(ctx, instance.Defaults{RegistrationPolicy: instance.PolicyClosed}); err != nil {
		t.Fatal(err)
	}
	if policy, _ := svc.RegistrationPolicy(ctx); policy != "open" {
		t.Errorf("after seed, policy = %q, want open (second seed must not override)", policy)
	}

	// Admin updates it; a member can't; a new Service on the same DB sees it (persistence).
	admin, member := as("a", authctx.RoleAdmin), as("m", authctx.RoleMember)
	closed := instancev1.RegistrationPolicy_REGISTRATION_POLICY_CLOSED
	if _, err := svc.UpdateSettings(member, connect.NewRequest(&instancev1.UpdateSettingsRequest{RegistrationPolicy: &closed})); code(err) != connect.CodePermissionDenied {
		t.Errorf("member UpdateSettings: %v", err)
	}
	res, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{RegistrationPolicy: &closed}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.RegistrationPolicy != closed {
		t.Errorf("after update: %+v", res.Msg.Status)
	}
	if policy, _ := instance.New(pool, users).RegistrationPolicy(ctx); policy != "closed" {
		t.Errorf("persisted policy = %q", policy)
	}
	// Space creation defaults to admins; admin can open it to space admins.
	if ok, _ := svc.SpaceAdminsMayCreateSpaces(ctx); ok {
		t.Error("space creation should default to admins only")
	}
	spaceAdmins := instancev1.SpaceCreationPolicy_SPACE_CREATION_POLICY_SPACE_ADMINS
	res2, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{SpaceCreation: &spaceAdmins}))
	if err != nil || res2.Msg.Status.SpaceCreation != spaceAdmins {
		t.Errorf("space creation update: %v %v", res2, err)
	}
	if ok, _ := svc.SpaceAdminsMayCreateSpaces(ctx); !ok {
		t.Error("space admins should be allowed after the update")
	}
	retired := instancev1.SpaceCreationPolicy(2)
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{SpaceCreation: &retired})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("the withdrawn everyone choice: %v", err)
	}
	// Adding emoji defaults to server admins; an admin can let space
	// admins add them too.
	if ok, _ := svc.SpaceAdminsMayAddEmoji(ctx); ok {
		t.Error("adding emoji should default to server admins only")
	}
	emojiSpaceAdmins := instancev1.EmojiCreationPolicy_EMOJI_CREATION_POLICY_SPACE_ADMINS
	res3, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{EmojiCreation: &emojiSpaceAdmins}))
	if err != nil || res3.Msg.Status.EmojiCreation != emojiSpaceAdmins {
		t.Errorf("emoji creation update: %v %v", res3, err)
	}
	if ok, _ := svc.SpaceAdminsMayAddEmoji(ctx); !ok {
		t.Error("space admins should be allowed after the update")
	}
	bad := instancev1.RegistrationPolicy_REGISTRATION_POLICY_UNSPECIFIED
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{RegistrationPolicy: &bad})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("unspecified policy: %v", err)
	}
}

func TestInstanceName(t *testing.T) {
	pool := dbtest.New(t)
	users := newFakeUsers()
	admin := as("a", authctx.RoleAdmin)
	ctx := context.Background()

	// Nothing saved and no env (a wiped database under a running server):
	// "Stoop", never blank.
	svc := instance.New(pool, users)
	if got, _ := svc.InstanceName(ctx); got != "Stoop" {
		t.Errorf("unseeded name = %q, want Stoop", got)
	}

	// No env fallback: Seed picks a random "Adjective Noun" name, and a
	// second Seed call (a restart) must not pick a different one.
	if err := svc.Seed(ctx, instance.Defaults{}); err != nil {
		t.Fatal(err)
	}
	first, err := svc.InstanceName(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if first == "" || first == "Stoop" {
		t.Errorf("random instance name = %q", first)
	}
	if err := svc.Seed(ctx, instance.Defaults{}); err != nil {
		t.Fatal(err)
	}
	if again, _ := svc.InstanceName(ctx); again != first {
		t.Errorf("second seed changed the name: %q -> %q", first, again)
	}

	// An admin can rename it; a member can't; blank and over-length are
	// refused.
	name := "The Bramblewood"
	res, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &name}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.InstanceName != name {
		t.Errorf("after rename, status name = %q", res.Msg.Status.InstanceName)
	}
	member := as("m", authctx.RoleMember)
	if _, err := svc.UpdateSettings(member, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &name})); code(err) != connect.CodePermissionDenied {
		t.Errorf("member rename: %v", err)
	}
	blank := "   "
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &blank})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("blank name: %v", err)
	}
	tooLong := strings.Repeat("x", 101)
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{InstanceName: &tooLong})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("over-length name: %v", err)
	}

	// STOOP_INSTANCE_NAME seeds the name; a later change to it doesn't.
	envSvc := instance.New(dbtest.New(t), users)
	if err := envSvc.Seed(ctx, instance.Defaults{InstanceNameEnv: "Env Instance"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := envSvc.InstanceName(ctx); got != "Env Instance" {
		t.Errorf("seeded from env = %q", got)
	}
	if err := envSvc.Seed(ctx, instance.Defaults{InstanceNameEnv: "Renamed In Env"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := envSvc.InstanceName(ctx); got != "Env Instance" {
		t.Errorf("a changed env replaced the saved name: %q", got)
	}
}

func TestUserAdministration(t *testing.T) {
	pool := dbtest.New(t)
	users := newFakeUsers(
		instance.UserSummary{ID: "a", Username: "alice", Role: authctx.RoleAdmin},
		instance.UserSummary{ID: "b", Username: "bob", Role: authctx.RoleMember},
	)
	svc := instance.New(pool, users)
	admin, member := as("a", authctx.RoleAdmin), as("b", authctx.RoleMember)
	ADMIN, MEMBER := authv1.InstanceRole_INSTANCE_ROLE_ADMIN, authv1.InstanceRole_INSTANCE_ROLE_MEMBER

	if _, err := svc.ListUsers(member, connect.NewRequest(&instancev1.ListUsersRequest{})); code(err) != connect.CodePermissionDenied {
		t.Errorf("member ListUsers: %v", err)
	}
	if res, err := svc.ListUsers(admin, connect.NewRequest(&instancev1.ListUsersRequest{})); err != nil || len(res.Msg.Users) != 2 {
		t.Errorf("admin ListUsers: %v %v", res, err)
	}
	// Self-changes and last-admin protections.
	if _, err := svc.SetUserRole(admin, connect.NewRequest(&instancev1.SetUserRoleRequest{UserId: "a", Role: MEMBER})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("own role: %v", err)
	}
	if _, err := svc.ResetUserPassword(member, connect.NewRequest(&instancev1.ResetUserPasswordRequest{UserId: "a"})); code(err) != connect.CodePermissionDenied {
		t.Errorf("member ResetUserPassword: %v", err)
	}
	if _, err := svc.ResetUserPassword(admin, connect.NewRequest(&instancev1.ResetUserPasswordRequest{UserId: "a"})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("reset own password: want invalid_argument, got %v", err)
	}
	if res, err := svc.ResetUserPassword(admin, connect.NewRequest(&instancev1.ResetUserPasswordRequest{UserId: "b"})); err != nil || res.Msg.TemporaryPassword != "temp-password" || res.Msg.User.Username != "bob" {
		t.Errorf("admin resets bob: %v %v", res, err)
	}
	if _, err := svc.SetUserActive(admin, connect.NewRequest(&instancev1.SetUserActiveRequest{UserId: "a", Active: false})); code(err) != connect.CodeInvalidArgument {
		t.Errorf("deactivate self: %v", err)
	}
	// Promote bob, then alice can be demoted; demote bob again → alice is last admin → protected.
	if _, err := svc.SetUserRole(admin, connect.NewRequest(&instancev1.SetUserRoleRequest{UserId: "b", Role: ADMIN})); err != nil {
		t.Fatal(err)
	}
	bobAdmin := as("b", authctx.RoleAdmin)
	if _, err := svc.SetUserRole(bobAdmin, connect.NewRequest(&instancev1.SetUserRoleRequest{UserId: "a", Role: MEMBER})); err != nil {
		t.Errorf("demoting alice with two admins: %v", err)
	}
	if _, err := svc.SetUserRole(bobAdmin, connect.NewRequest(&instancev1.SetUserRoleRequest{UserId: "a", Role: ADMIN})); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SetUserRole(admin, connect.NewRequest(&instancev1.SetUserRoleRequest{UserId: "b", Role: MEMBER})); err != nil {
		t.Fatal(err)
	}
	// bob is a member again; nobody but alice is admin.
	if _, err := svc.SetUserActive(bobAdmin, connect.NewRequest(&instancev1.SetUserActiveRequest{UserId: "a", Active: false})); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("deactivating the last admin: want failed_precondition, got %v", err)
	}
	// Deactivate / reactivate a member.
	res, err := svc.SetUserActive(admin, connect.NewRequest(&instancev1.SetUserActiveRequest{UserId: "b", Active: false}))
	if err != nil || res.Msg.User.DeactivatedAt == nil {
		t.Errorf("deactivate bob: %v %v", res, err)
	}
	res, err = svc.SetUserActive(admin, connect.NewRequest(&instancev1.SetUserActiveRequest{UserId: "b", Active: true}))
	if err != nil || res.Msg.User.DeactivatedAt != nil {
		t.Errorf("reactivate bob: %v %v", res, err)
	}
}

func (f *fakeUsers) RenameUser(_ context.Context, userID string, username, displayName *string) (instance.UserSummary, error) {
	user, ok := f.users[userID]
	if !ok {
		return instance.UserSummary{}, connect.NewError(connect.CodeNotFound, errors.New("user not found"))
	}
	if username != nil {
		user.Username = *username
	}
	if displayName != nil {
		user.DisplayName = *displayName
	}
	return *user, nil
}

func (f *fakeUsers) SetUsernameFrozen(_ context.Context, userID string, frozen bool) (instance.UserSummary, error) {
	user, ok := f.users[userID]
	if !ok {
		return instance.UserSummary{}, connect.NewError(connect.CodeNotFound, errors.New("user not found"))
	}
	user.UsernameFrozen = frozen
	return *user, nil
}

func (f *fakeUsers) ClearUserProfile(_ context.Context, userID string, pronouns, bio bool) (instance.UserSummary, error) {
	user, ok := f.users[userID]
	if !ok {
		return instance.UserSummary{}, connect.NewError(connect.CodeNotFound, errors.New("user not found"))
	}
	if pronouns {
		user.Pronouns = ""
	}
	if bio {
		user.Bio = ""
	}
	return *user, nil
}

func TestClearUserProfile(t *testing.T) {
	users := newFakeUsers(
		instance.UserSummary{ID: "a1", Username: "casey", Role: authctx.RoleAdmin},
		instance.UserSummary{ID: "m1", Username: "robin", Role: authctx.RoleMember,
			Pronouns: "any", Bio: "Something to take down."},
	)
	svc := instance.New(dbtest.New(t), users)
	admin, member := as("a1", authctx.RoleAdmin), as("m1", authctx.RoleMember)

	// Moderation is admins only, and a member can't clear their own this
	// way either — that is the profile page's job.
	_, err := svc.ClearUserProfile(member, connect.NewRequest(&instancev1.ClearUserProfileRequest{
		UserId: "m1", Bio: true,
	}))
	apierrtest.ExpectCode(t, err, connect.CodePermissionDenied, "member clearing a profile")
	// Asking for nothing is a mistake worth naming, not a silent no-op.
	_, err = svc.ClearUserProfile(admin, connect.NewRequest(&instancev1.ClearUserProfileRequest{UserId: "m1"}))
	apierrtest.ExpectCode(t, err, connect.CodeInvalidArgument, "clearing neither field")
	res, err := svc.ClearUserProfile(admin, connect.NewRequest(&instancev1.ClearUserProfileRequest{
		UserId: "m1", Bio: true,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.User.Bio != "" || res.Msg.User.Pronouns != "any" {
		t.Errorf("cleared the wrong field: %+v", res.Msg.User)
	}
}

// Renaming and clearing go down the ranks only: the owner over admins,
// admins over members, nobody over the owner or themselves.
func TestProfileModerationFollowsRank(t *testing.T) {
	users := newFakeUsers(
		instance.UserSummary{ID: "o1", Username: "casey", Role: authctx.RoleAdmin, IsOwner: true, Bio: "owner"},
		instance.UserSummary{ID: "a1", Username: "ada", Role: authctx.RoleAdmin, Bio: "admin"},
		instance.UserSummary{ID: "a2", Username: "bea", Role: authctx.RoleAdmin, Bio: "admin"},
		instance.UserSummary{ID: "m1", Username: "robin", Role: authctx.RoleMember, Bio: "member"},
	)
	svc := instance.New(dbtest.New(t), users)
	owner, admin := as("o1", authctx.RoleAdmin), as("a1", authctx.RoleAdmin)
	clear := func(ctx context.Context, id string) error {
		_, err := svc.ClearUserProfile(ctx, connect.NewRequest(&instancev1.ClearUserProfileRequest{UserId: id, Bio: true}))
		return err
	}
	name := "renamed"
	rename := func(ctx context.Context, id string) error {
		_, err := svc.RenameUser(ctx, connect.NewRequest(&instancev1.RenameUserRequest{UserId: id, DisplayName: &name}))
		return err
	}
	for _, testCase := range []struct {
		what string
		err  error
		want connect.Code
	}{
		{"admin clears the owner", clear(admin, "o1"), connect.CodePermissionDenied},
		{"admin renames the owner", rename(admin, "o1"), connect.CodePermissionDenied},
		{"admin clears another admin", clear(admin, "a2"), connect.CodePermissionDenied},
		{"admin renames another admin", rename(admin, "a2"), connect.CodePermissionDenied},
		{"owner clears their own here", clear(owner, "o1"), connect.CodeInvalidArgument},
		{"admin clears a member", clear(admin, "m1"), 0},
		{"owner clears an admin", clear(owner, "a2"), 0},
		{"owner renames an admin", rename(owner, "a1"), 0},
	} {
		if got := code(testCase.err); got != testCase.want {
			t.Errorf("%s: want %v, got %v", testCase.what, testCase.want, testCase.err)
		}
	}
}

func TestSetUsernameFrozen(t *testing.T) {
	users := newFakeUsers(
		instance.UserSummary{ID: "a1", Username: "ada", Role: authctx.RoleAdmin},
		instance.UserSummary{ID: "m1", Username: "loud", Role: authctx.RoleMember},
	)
	svc := instance.New(dbtest.New(t), users)
	admin, member := as("a1", authctx.RoleAdmin), as("m1", authctx.RoleMember)

	freeze := func(ctx context.Context, id string, frozen bool) error {
		_, err := svc.SetUsernameFrozen(ctx, connect.NewRequest(&instancev1.SetUsernameFrozenRequest{
			UserId: id, Frozen: frozen,
		}))
		return err
	}
	if err := freeze(member, "m1", true); code(err) != connect.CodePermissionDenied {
		t.Errorf("member freezing: want permission_denied, got %v", err)
	}
	if err := freeze(admin, "a1", true); code(err) != connect.CodeInvalidArgument {
		t.Errorf("freezing an admin: want invalid_argument, got %v", err)
	}
	if err := freeze(admin, "m1", true); err != nil {
		t.Fatalf("freeze member: %v", err)
	}
	if !users.users["m1"].UsernameFrozen {
		t.Error("member not frozen")
	}
	if err := freeze(admin, "m1", false); err != nil || users.users["m1"].UsernameFrozen {
		t.Errorf("unfreeze: %v, frozen=%v", err, users.users["m1"].UsernameFrozen)
	}
}

// The per-file upload cap: reported as the number in force (the default
// until an operator sets their own), accepted above the default with no
// maximum, and cleared back to the default by 0.
func TestMaxUploadBytes(t *testing.T) {
	pool := dbtest.New(t)
	svc := instance.New(pool, newFakeUsers())
	const fallback = 500 << 20
	svc.UseDefaultMaxUpload(fallback)
	ctx, admin := context.Background(), as("a", authctx.RoleAdmin)

	st, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if st.Msg.MaxUploadBytes != fallback {
		t.Errorf("unset status = %d, want the default %d", st.Msg.MaxUploadBytes, fallback)
	}

	set := func(limit int64) (*connect.Response[instancev1.UpdateSettingsResponse], error) {
		return svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{MaxUploadBytes: &limit}))
	}
	res, err := set(8 << 20)
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.MaxUploadBytes != 8<<20 {
		t.Errorf("after update = %d, want %d", res.Msg.Status.MaxUploadBytes, 8<<20)
	}
	// files reads the operator's raw setting through the port.
	if limit, _ := svc.MaxUploadBytes(ctx); limit != 8<<20 {
		t.Errorf("port = %d, want %d", limit, 8<<20)
	}
	// Above the default, and far above it: nothing of the server's bounds it.
	for _, limit := range []int64{fallback + 1, 2 << 30, 64 << 30} {
		res, err := set(limit)
		if err != nil {
			t.Fatalf("set %d: %v", limit, err)
		}
		if res.Msg.Status.MaxUploadBytes != limit {
			t.Errorf("after setting %d: status = %d", limit, res.Msg.Status.MaxUploadBytes)
		}
		if port, _ := svc.MaxUploadBytes(ctx); port != limit {
			t.Errorf("after setting %d: port = %d", limit, port)
		}
	}
	// Nor above the total storage limit: a per-file cap bigger than the
	// whole disk allowance could never be reached.
	quota := int64(16 << 20)
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{StorageQuotaBytes: &quota})); err != nil {
		t.Fatal(err)
	}
	if _, err := set(32 << 20); code(err) != connect.CodeInvalidArgument || !strings.Contains(err.Error(), "limit of 17 MB") {
		t.Errorf("above the storage limit: %v", err)
	}
	if _, err := set(12 << 20); err != nil {
		t.Errorf("under the storage limit: %v", err)
	}
	// Both in one call are judged against the new total, not the old one.
	bigger, perFile := int64(64<<20), int64(32<<20)
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{
		StorageQuotaBytes: &bigger, MaxUploadBytes: &perFile,
	})); err != nil {
		t.Errorf("raising both together: %v", err)
	}
	if _, err := set(-1); code(err) != connect.CodeInvalidArgument {
		t.Errorf("negative: %v", err)
	}
	res, err = set(0)
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.MaxUploadBytes != fallback {
		t.Errorf("after clearing = %d, want the default %d", res.Msg.Status.MaxUploadBytes, fallback)
	}
}

func (f *fakeUsers) ListUserTokens(context.Context, string) ([]*authv1.PersonalToken, error) {
	return nil, nil
}

func (f *fakeUsers) RevokeUserToken(context.Context, string, string) error { return nil }
func (f *fakeUsers) TransferOwnership(context.Context, string, string) (instance.UserSummary, error) {
	return instance.UserSummary{}, nil
}

func TestWebhookSwitches(t *testing.T) {
	pool := dbtest.New(t)
	svc := instance.New(pool, newFakeUsers())
	svc.UseWebhooksEnv(true)
	ctx := context.Background()
	admin, member := as("a", authctx.RoleAdmin), as("m", authctx.RoleMember)

	// Defaults: available, outgoing on, private targets off.
	st, err := svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if !st.Msg.WebhooksAvailable || !st.Msg.WebhooksOutgoing || st.Msg.WebhooksAllowPrivateTargets {
		t.Errorf("fresh switches = %+v", st.Msg)
	}
	on, off := true, false
	if _, err := svc.UpdateSettings(member, connect.NewRequest(&instancev1.UpdateSettingsRequest{WebhooksOutgoing: &off})); code(err) != connect.CodePermissionDenied {
		t.Errorf("member flipped a switch: %v", err)
	}
	res, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{WebhooksOutgoing: &off, WebhooksAllowPrivateTargets: &on}))
	if err != nil {
		t.Fatal(err)
	}
	if res.Msg.Status.WebhooksOutgoing || !res.Msg.Status.WebhooksAllowPrivateTargets {
		t.Errorf("after update = %+v", res.Msg.Status)
	}
	// The integrations port reads the same values, under the env floor.
	if out, _ := svc.WebhooksOutgoing(ctx); out {
		t.Error("port: outgoing should be off")
	}
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{WebhooksOutgoing: &on})); err != nil {
		t.Fatal(err)
	}
	if out, _ := svc.WebhooksOutgoing(ctx); !out {
		t.Error("port: outgoing should be on")
	}
	svc.UseWebhooksEnv(false)
	if out, _ := svc.WebhooksOutgoing(ctx); out {
		t.Error("port: the env floor should win")
	}
	st, _ = svc.GetInstanceStatus(ctx, connect.NewRequest(&instancev1.GetInstanceStatusRequest{}))
	if st.Msg.WebhooksAvailable {
		t.Error("status should say the operator turned webhooks off")
	}
}

// A save that carries no per-file cap leaves it as it was: unset stays
// unset, so the default goes on applying, even with a storage limit
// smaller than that default.
func TestSavingTheQuotaAloneLeavesThePerFileCap(t *testing.T) {
	pool := dbtest.New(t)
	svc := instance.New(pool, newFakeUsers())
	const fallback = 500 << 20
	svc.UseDefaultMaxUpload(fallback)
	ctx, admin := context.Background(), as("a", authctx.RoleAdmin)
	saveQuota := func(quota int64) *instancev1.GetInstanceStatusResponse {
		t.Helper()
		res, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{StorageQuotaBytes: &quota}))
		if err != nil {
			t.Fatalf("save a storage limit of %d alone: %v", quota, err)
		}
		return res.Msg.Status
	}

	// 0.5 GB as the admin page counts it, under the default of 500 MiB.
	if status := saveQuota(500_000_000); status.MaxUploadBytes != fallback {
		t.Errorf("status after the quota alone = %d, want the default %d", status.MaxUploadBytes, fallback)
	}
	if stored, err := svc.MaxUploadBytes(ctx); err != nil || stored != 0 {
		t.Errorf("the cap was stored as %d (%v), want it left unset", stored, err)
	}

	// A cap the operator did set is left as it is, too.
	perFile := int64(8 << 20)
	if _, err := svc.UpdateSettings(admin, connect.NewRequest(&instancev1.UpdateSettingsRequest{MaxUploadBytes: &perFile})); err != nil {
		t.Fatal(err)
	}
	if status := saveQuota(2_000_000_000); status.MaxUploadBytes != perFile {
		t.Errorf("status after the quota alone = %d, want the operator's %d", status.MaxUploadBytes, perFile)
	}
}
