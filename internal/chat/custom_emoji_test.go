package chat_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
)

// fakeEmojiFiles stands in for the files module: it records each image
// as a files row, as the real one does, an animated one ("gif") with a
// still, and remembers what was deleted.
type fakeEmojiFiles struct {
	pool    *pgxpool.Pool
	mu      sync.Mutex
	deleted []string
	// together, when set, holds each image until that many have
	// arrived, so concurrent adds have all passed the early checks.
	together *sync.WaitGroup
}

func (fake *fakeEmojiFiles) file(ctx context.Context, ownerID string) (string, error) {
	id := uuid.NewString()
	_, err := fake.pool.Exec(ctx, `INSERT INTO files (id, kind, owner_id, content_type, size, sha256, storage_key, name)
		VALUES ($1, 'emoji', $2, 'image/png', 1, '\x00', $3, '')`, id, ownerID, "emoji/"+id)
	return id, err
}

func (fake *fakeEmojiFiles) StoreEmojiImage(ctx context.Context, ownerID string, data []byte) (string, string, error) {
	if string(data) == "refuse" {
		return "", "", connect.NewError(connect.CodeInvalidArgument, errors.New("That image is over 1 MB."))
	}
	if fake.together != nil {
		fake.together.Done()
		fake.together.Wait()
	}
	fileID, err := fake.file(ctx, ownerID)
	if err != nil || string(data) != "gif" {
		return fileID, "", err
	}
	stillID, err := fake.file(ctx, ownerID)
	return fileID, stillID, err
}

func (fake *fakeEmojiFiles) GetFiles(context.Context, []string) ([]chat.FileRecord, error) {
	return nil, nil
}

func (fake *fakeEmojiFiles) DeleteFiles(ctx context.Context, ids []string) error {
	fake.mu.Lock()
	fake.deleted = append(fake.deleted, ids...)
	fake.mu.Unlock()
	_, err := fake.pool.Exec(ctx, `DELETE FROM files WHERE id = ANY($1::uuid[])`, ids)
	return err
}

type emojiPolicy bool

func (p emojiPolicy) SpaceAdminsMayAddEmoji(context.Context) (bool, error) { return bool(p), nil }

// everyone is the auth port: every person in the table who may sign in.
type everyone struct{ pool *pgxpool.Pool }

func (e everyone) ActivePersonIDs(ctx context.Context) ([]string, error) {
	rows, err := e.pool.Query(ctx, `SELECT id FROM users WHERE kind = 'person' AND deactivated_at IS NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

type emojiFixture struct {
	pool  *pgxpool.Pool
	bus   *events.InProcBus
	svc   *chat.Service
	files *fakeEmojiFiles
	// admin runs the server; ada is a member of nothing in particular.
	admin, ada context.Context
}

func newEmojiFixture(t *testing.T) emojiFixture {
	t.Helper()
	pool, bus, svc := newTestService(t)
	files := &fakeEmojiFiles{pool: pool}
	svc.UseFiles(files)
	svc.UseCustomEmoji(files, emojiPolicy(false), everyone{pool})
	return emojiFixture{
		pool: pool, bus: bus, svc: svc, files: files,
		admin: newUser(t, pool, "casey", authctx.RoleAdmin),
		ada:   newUser(t, pool, "ada", authctx.RoleMember),
	}
}

func (fixture emojiFixture) add(person context.Context, name, image string) (*chatv1.CustomEmoji, error) {
	res, err := fixture.svc.AddCustomEmoji(person, connect.NewRequest(&chatv1.AddCustomEmojiRequest{Name: name, Image: []byte(image)}))
	if err != nil {
		return nil, err
	}
	return res.Msg.Emoji, nil
}

func (fixture emojiFixture) list(t *testing.T, person context.Context) *chatv1.ListCustomEmojiResponse {
	t.Helper()
	res, err := fixture.svc.ListCustomEmoji(person, connect.NewRequest(&chatv1.ListCustomEmojiRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	return res.Msg
}

// fill adds emoji straight to the table until there are count.
func (fixture emojiFixture) fill(t *testing.T, count int) {
	t.Helper()
	ctx := context.Background()
	for i := range count {
		fileID, err := fixture.files.file(ctx, authctx.UserID(fixture.admin))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fixture.pool.Exec(ctx, `INSERT INTO custom_emoji (id, name, file_id, created_by) VALUES ($1, $2, $3, $4)`,
			uuid.NewString(), fmt.Sprintf("filler_%d", i), fileID, authctx.UserID(fixture.admin)); err != nil {
			t.Fatal(err)
		}
	}
}

func (fixture emojiFixture) emojiFileCount(t *testing.T) int {
	t.Helper()
	var count int
	if err := fixture.pool.QueryRow(context.Background(), `SELECT count(*) FROM files WHERE kind = 'emoji'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

// refused checks a refusal's code, words and, when given, field.
func refused(t *testing.T, err error, wantCode connect.Code, wantMessage, wantField, what string) {
	t.Helper()
	var cerr *connect.Error
	if !errors.As(err, &cerr) || cerr.Code() != wantCode || cerr.Message() != wantMessage {
		t.Errorf("%s: got %v, want %v %q", what, err, wantCode, wantMessage)
		return
	}
	if got := refusedField(err); got != wantField {
		t.Errorf("%s: field %q, want %q", what, got, wantField)
	}
}

func TestCustomEmojiAddListRemove(t *testing.T) {
	fixture := newEmojiFixture(t)
	added, err := fixture.add(fixture.admin, "  Bodega_Cat ", "gif")
	if err != nil {
		t.Fatal(err)
	}
	if added.Name != "bodega_cat" || added.FileId == "" || added.StillFileId == "" || !added.MayRemove {
		t.Errorf("added %+v", added)
	}
	if added.AddedBy.GetUsername() != "casey" || added.CreatedAt == nil {
		t.Errorf("added by %v at %v", added.AddedBy, added.CreatedAt)
	}
	still, err := fixture.add(fixture.admin, "porch_light", "png")
	if err != nil {
		t.Fatal(err)
	}
	if still.StillFileId != still.FileId {
		t.Errorf("a still emoji's still is %q, want its image %q", still.StillFileId, still.FileId)
	}

	// Anyone signed in lists them, by name; only the admin may add.
	adminList, adaList := fixture.list(t, fixture.admin), fixture.list(t, fixture.ada)
	if !adminList.MayAdd || adaList.MayAdd {
		t.Errorf("may_add: admin %v, ada %v", adminList.MayAdd, adaList.MayAdd)
	}
	var names []string
	for _, emoji := range adaList.Emoji {
		names = append(names, emoji.Name)
		if emoji.MayRemove {
			t.Errorf("ada may remove %s", emoji.Name)
		}
	}
	if !slices.Equal(names, []string{"bodega_cat", "porch_light"}) {
		t.Errorf("listed %v", names)
	}

	// The sweep's question: chat still points at both of its files.
	referenced, err := fixture.svc.ReferencedFiles(context.Background(), []string{added.FileId, added.StillFileId})
	if err != nil || len(referenced) != 2 {
		t.Errorf("referenced %v (%v), want both files", referenced, err)
	}

	if _, err := fixture.svc.RemoveCustomEmoji(fixture.admin, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: added.Id})); err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(fixture.files.deleted, added.FileId) || !slices.Contains(fixture.files.deleted, added.StillFileId) {
		t.Errorf("deleted %v, want both of bodega_cat's files", fixture.files.deleted)
	}
	if got := fixture.list(t, fixture.ada).Emoji; len(got) != 1 || got[0].Name != "porch_light" {
		t.Errorf("after the removal: %v", got)
	}
	referenced, err = fixture.svc.ReferencedFiles(context.Background(), []string{added.FileId, added.StillFileId})
	if err != nil || len(referenced) != 0 {
		t.Errorf("referenced %v (%v) after the removal", referenced, err)
	}
	_, err = fixture.svc.RemoveCustomEmoji(fixture.admin, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: added.Id}))
	if code(err) != connect.CodeNotFound {
		t.Errorf("removing it again: %v", err)
	}
}

func TestCustomEmojiRefusals(t *testing.T) {
	fixture := newEmojiFixture(t)
	const badName = "Use 2 to 32 letters, numbers and underscores."
	for _, name := range []string{"", "a", "bodega-cat", ":bodega_cat:", "café", "a_name_that_runs_past_thirty_two_x"} {
		_, err := fixture.add(fixture.admin, name, "png")
		refused(t, err, connect.CodeInvalidArgument, badName, "name", fmt.Sprintf("name %q", name))
	}

	// A standard emoji's name reads exactly as a taken one.
	_, err := fixture.add(fixture.admin, "Thumbsup", "png")
	refused(t, err, connect.CodeAlreadyExists, "There’s already an emoji called :thumbsup:.", "name", "a standard name")
	_, err = fixture.add(fixture.admin, "loudly_crying_face", "png")
	refused(t, err, connect.CodeAlreadyExists, "There’s already an emoji called :loudly_crying_face:.", "name", "a Unicode name")
	if _, err := fixture.add(fixture.admin, "bodega_cat", "png"); err != nil {
		t.Fatal(err)
	}
	_, err = fixture.add(fixture.admin, "BODEGA_CAT", "png")
	refused(t, err, connect.CodeAlreadyExists, "There’s already an emoji called :bodega_cat:.", "name", "a taken name")

	// The image's refusal comes back as the files module gave it.
	_, err = fixture.add(fixture.admin, "stoop_sign", "refuse")
	refused(t, err, connect.CodeInvalidArgument, "That image is over 1 MB.", "", "a refused image")

	_, err = fixture.add(fixture.ada, "stoop_sign", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a member")

	if got := fixture.emojiFileCount(t); got != 1 {
		t.Errorf("%d emoji files, want bodega_cat's alone", got)
	}
}

func TestCustomEmojiFull(t *testing.T) {
	fixture := newEmojiFixture(t)
	fixture.fill(t, chat.MaxCustomEmoji)
	_, err := fixture.add(fixture.admin, "one_more", "png")
	refused(t, err, connect.CodeResourceExhausted,
		"This server has 500 emoji, the most it can hold. Remove one to add another.", "", "the 501st")
	if got := fixture.emojiFileCount(t); got != chat.MaxCustomEmoji {
		t.Errorf("%d emoji files, want %d", got, chat.MaxCustomEmoji)
	}
}

// Two adds at once with one place left: one lands, the other is told
// the server is full, and its files go.
func TestCustomEmojiLimitHoldsUnderTwoAdds(t *testing.T) {
	fixture := newEmojiFixture(t)
	fixture.fill(t, chat.MaxCustomEmoji-1)
	errs := addAtOnce(fixture, "first_in", "second_in")
	if landed := countNil(errs); landed != 1 {
		t.Fatalf("%d adds landed: %v", landed, errs)
	}
	for _, err := range errs {
		if err != nil && code(err) != connect.CodeResourceExhausted {
			t.Errorf("the loser: %v, want the full refusal", err)
		}
	}
	if got := len(fixture.list(t, fixture.admin).Emoji); got != chat.MaxCustomEmoji {
		t.Errorf("%d emoji, want %d", got, chat.MaxCustomEmoji)
	}
	// The fillers' one file each, and the winner's image and still.
	if want := chat.MaxCustomEmoji - 1 + 2; fixture.emojiFileCount(t) != want {
		t.Errorf("%d emoji files, want %d: the loser's are gone", fixture.emojiFileCount(t), want)
	}
}

// Two adds of one name at once: one lands, the other is told the name
// is taken, and its files go.
func TestCustomEmojiNameHoldsUnderTwoAdds(t *testing.T) {
	fixture := newEmojiFixture(t)
	errs := addAtOnce(fixture, "party_parrot", "party_parrot")
	if landed := countNil(errs); landed != 1 {
		t.Fatalf("%d adds landed: %v", landed, errs)
	}
	for _, err := range errs {
		if err != nil {
			refused(t, err, connect.CodeAlreadyExists, "There’s already an emoji called :party_parrot:.", "name", "the loser")
		}
	}
	if got := fixture.emojiFileCount(t); got != 2 {
		t.Errorf("%d emoji files, want the winner's image and still", got)
	}
}

// addAtOnce runs one add per name at once, each held at its image until
// all have passed the early checks, so the insert is what decides.
func addAtOnce(fixture emojiFixture, names ...string) []error {
	fixture.files.together = &sync.WaitGroup{}
	fixture.files.together.Add(len(names))
	defer func() { fixture.files.together = nil }()
	errs := make([]error, len(names))
	var done sync.WaitGroup
	for i, name := range names {
		done.Add(1)
		go func() {
			defer done.Done()
			_, errs[i] = fixture.add(fixture.admin, name, "gif")
		}()
	}
	done.Wait()
	return errs
}

func countNil(errs []error) int {
	count := 0
	for _, err := range errs {
		if err == nil {
			count++
		}
	}
	return count
}

func TestCustomEmojiBotsAndTokens(t *testing.T) {
	fixture := newEmojiFixture(t)
	added, err := fixture.add(fixture.admin, "bodega_cat", "png")
	if err != nil {
		t.Fatal(err)
	}
	spaceID := uuid.NewString()
	if _, err := fixture.pool.Exec(context.Background(), `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Stoop', $2)`,
		spaceID, authctx.UserID(fixture.admin)); err != nil {
		t.Fatal(err)
	}
	bot := tokenIdentity(newBot(t, fixture.pool, "porchbot"), spaceID, authctx.SpaceRead, authctx.SpaceManage)
	if list := fixture.list(t, bot); len(list.Emoji) != 1 || list.MayAdd || list.Emoji[0].MayRemove {
		t.Errorf("a bot lists %d, may add %v", len(list.Emoji), list.MayAdd)
	}
	_, err = fixture.add(bot, "bot_made", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a bot")
	_, err = fixture.svc.RemoveCustomEmoji(bot, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: added.Id}))
	refused(t, err, connect.CodePermissionDenied, "You can’t remove this emoji.", "", "a bot removing")

	// A server admin's personal token adds only when it carries emoji.manage.
	adminToken := func(grants ...authctx.Action) context.Context {
		return authctx.WithIdentity(context.Background(), authctx.Identity{
			UserID: authctx.UserID(fixture.admin), Role: authctx.RoleAdmin, Kind: authctx.KindPerson,
			Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: grants},
		})
	}
	_, err = fixture.add(adminToken(authctx.InstanceSettingsManage), "token_made", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a token without emoji.manage")
	if _, err := fixture.add(adminToken(authctx.EmojiManage), "token_made", "png"); err != nil {
		t.Errorf("a token with emoji.manage: %v", err)
	}
}

// Adding and removing tell every person on their own topic, so their
// clients refetch.
func TestCustomEmojiChangedEvent(t *testing.T) {
	fixture := newEmojiFixture(t)
	sub := fixture.bus.Subscribe(events.UserTopic(authctx.UserID(fixture.ada)), events.UserTopic(authctx.UserID(fixture.admin)))
	defer sub.Close()
	added, err := fixture.add(fixture.admin, "bodega_cat", "png")
	if err != nil {
		t.Fatal(err)
	}
	expectEmojiEvents(t, sub, 2)
	if _, err := fixture.svc.RemoveCustomEmoji(fixture.admin, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: added.Id})); err != nil {
		t.Fatal(err)
	}
	expectEmojiEvents(t, sub, 2)

	// A refused add says nothing.
	if _, err := fixture.add(fixture.ada, "nope", "png"); err == nil {
		t.Fatal("ada added one")
	}
	select {
	case ev := <-sub.Events():
		t.Errorf("a refused add published %v", ev)
	case <-time.After(100 * time.Millisecond):
	}
}

func expectEmojiEvents(t *testing.T, sub *events.Subscription, count int) {
	t.Helper()
	for range count {
		select {
		case ev := <-sub.Events():
			if _, ok := ev.Payload.(*realtimev1.ServerEvent_CustomEmojiChanged); !ok {
				t.Errorf("got %T, want custom_emoji_changed", ev.Payload)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("no custom_emoji_changed")
		}
	}
}

// Under the space admins setting, the owner or an admin of any space
// adds emoji and removes their own, and stops on losing the role; a
// member never adds, and a server admin removes anyone's.
func TestCustomEmojiSpaceAdmins(t *testing.T) {
	fixture := newEmojiFixture(t)
	ctx := context.Background()
	bea := newUser(t, fixture.pool, "bea", authctx.RoleMember)
	cal := newUser(t, fixture.pool, "cal", authctx.RoleMember)
	spaceID := uuid.NewString()
	if _, err := fixture.pool.Exec(ctx, `INSERT INTO spaces (id, name, owner_id) VALUES ($1, 'Stoop', $2)`, spaceID, authctx.UserID(fixture.admin)); err != nil {
		t.Fatal(err)
	}
	for person, role := range map[context.Context]string{fixture.admin: "owner", bea: "admin", cal: "admin", fixture.ada: "member"} {
		if _, err := fixture.pool.Exec(ctx, `INSERT INTO space_members (space_id, user_id, role, user_kind) VALUES ($1, $2, $3, 'person')`,
			spaceID, authctx.UserID(person), role); err != nil {
			t.Fatal(err)
		}
	}

	// Server admins only, the default: a space admin is refused.
	_, err := fixture.add(bea, "beas", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a space admin under the default")

	fixture.svc.UseCustomEmoji(fixture.files, emojiPolicy(true), everyone{fixture.pool})
	if !fixture.list(t, bea).MayAdd || fixture.list(t, fixture.ada).MayAdd {
		t.Error("may_add: want bea yes, ada no")
	}
	beas, err := fixture.add(bea, "beas", "png")
	if err != nil {
		t.Fatal(err)
	}
	cals, err := fixture.add(cal, "cals", "png")
	if err != nil {
		t.Fatal(err)
	}
	_, err = fixture.add(fixture.ada, "adas", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a member")

	mayRemove := func(person context.Context) map[string]bool {
		out := map[string]bool{}
		for _, emoji := range fixture.list(t, person).Emoji {
			out[emoji.Name] = emoji.MayRemove
		}
		return out
	}
	if got := mayRemove(bea); !got["beas"] || got["cals"] {
		t.Errorf("bea may remove %v, want her own alone", got)
	}
	_, err = fixture.svc.RemoveCustomEmoji(bea, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: cals.Id}))
	refused(t, err, connect.CodePermissionDenied, "You can’t remove this emoji.", "", "bea removing cal's")

	// Demoted, bea neither adds nor removes her own.
	if _, err := fixture.pool.Exec(ctx, `UPDATE space_members SET role = 'member' WHERE user_id = $1`, authctx.UserID(bea)); err != nil {
		t.Fatal(err)
	}
	if list := fixture.list(t, bea); list.MayAdd {
		t.Error("a demoted space admin may still add")
	}
	_, err = fixture.add(bea, "beas_again", "png")
	refused(t, err, connect.CodePermissionDenied, "You can’t add emoji on this server.", "", "a demoted space admin")
	_, err = fixture.svc.RemoveCustomEmoji(bea, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: beas.Id}))
	refused(t, err, connect.CodePermissionDenied, "You can’t remove this emoji.", "", "a demoted space admin removing her own")

	// Cal removes his own; the server admin removes bea's.
	if _, err := fixture.svc.RemoveCustomEmoji(cal, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: cals.Id})); err != nil {
		t.Errorf("cal removing his own: %v", err)
	}
	if _, err := fixture.svc.RemoveCustomEmoji(fixture.admin, connect.NewRequest(&chatv1.RemoveCustomEmojiRequest{Id: beas.Id})); err != nil {
		t.Errorf("the server admin removing bea's: %v", err)
	}
	if got := fixture.list(t, fixture.admin).Emoji; len(got) != 0 {
		t.Errorf("left %v", got)
	}
}
