package chat_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	accessv1 "github.com/getstoop/stoop/gen/stoop/access/v1"
	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/db/dbtest"
	"github.com/getstoop/stoop/internal/events"
)

// botDirectory reads users and their kind from the table.
type botDirectory struct{ pool *pgxpool.Pool }

func (d botDirectory) GetUsers(ctx context.Context, ids []string) ([]chat.UserRecord, error) {
	rows, err := d.pool.Query(ctx, `SELECT id, username, role, kind FROM users WHERE id = ANY($1::uuid[])`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []chat.UserRecord
	for rows.Next() {
		var r chat.UserRecord
		var role, kind string
		if err := rows.Scan(&r.ID, &r.Username, &role, &kind); err != nil {
			return nil, err
		}
		r.InstanceAdmin, r.Kind = role == "admin", authctx.IdentityKind(kind)
		out = append(out, r)
	}
	return out, rows.Err()
}

func newBot(t *testing.T, pool *pgxpool.Pool, name string) string {
	t.Helper()
	id := uuid.NewString()
	if _, err := pool.Exec(context.Background(),
		// Any person serves as the creator a bot's row must name.
		`INSERT INTO users (id, username, display_name, role, kind, created_by)
		 VALUES ($1, $2, $3, 'member', 'bot', (SELECT id FROM users WHERE kind = 'person' ORDER BY created_at LIMIT 1))`, id, name, name); err != nil {
		t.Fatal(err)
	}
	return id
}

// tokenIdentity is a bot posting with a bot token bounded to one space,
// with the given grant.
func tokenIdentity(botID, spaceID string, grants ...authctx.Action) context.Context {
	return authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: botID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{
			ID: uuid.NewString(), Kind: authctx.CredentialBotToken, Grants: grants,
			Spaces: []string{spaceID},
		},
	})
}

func TestBotsInSpaces(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	bot := newBot(t, pool, "uptime")
	bg := context.Background()

	// A bot can't be messaged, and doesn't appear as a candidate.
	if _, err := svc.OpenDirectMessage(owner, connect.NewRequest(&chatv1.OpenDirectMessageRequest{UserIds: []string{bot}})); code(err) != connect.CodePermissionDenied {
		t.Errorf("DM to a bot: %v", err)
	}
	if err := svc.AddBotMember(bg, spaceID, bot); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddBotMember(bg, spaceID, bot); err != nil {
		t.Errorf("adding twice should be fine: %v", err)
	}
	cands, err := svc.ListDirectMessageCandidates(owner, connect.NewRequest(&chatv1.ListDirectMessageCandidatesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(cands.Msg.Users) != 0 {
		t.Errorf("bot listed as a DM candidate: %+v", cands.Msg.Users)
	}
	// The roster and the author line both say what it is.
	member, err := svc.Member(bg, spaceID, bot)
	if err != nil {
		t.Fatal(err)
	}
	if member.Kind != accessv1.IdentityKind_IDENTITY_KIND_BOT {
		t.Errorf("bot member kind = %v", member.Kind)
	}
	ownerMember, err := svc.Member(bg, spaceID, authctx.UserID(owner))
	if err != nil {
		t.Fatal(err)
	}
	if ownerMember.Kind != accessv1.IdentityKind_IDENTITY_KIND_PERSON {
		t.Errorf("owner member kind = %v", ownerMember.Kind)
	}
	if got, err := svc.ChannelSpace(bg, channelID); err != nil || got != spaceID {
		t.Errorf("ChannelSpace = %q, %v", got, err)
	}
	if name, err := svc.SpaceName(bg, spaceID); err != nil || name != "Porch" {
		t.Errorf("SpaceName = %q, %v", name, err)
	}

	// The Bot role holds @channel, so the token's grant alone decides, and
	// neither answer touches the role.
	post := func(ctx context.Context) *chatv1.Message {
		t.Helper()
		res, err := svc.SendMessage(ctx, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "@channel disk failing"}))
		if err != nil {
			t.Fatal(err)
		}
		return res.Msg.Message
	}
	if quiet := post(tokenIdentity(bot, spaceID, authctx.MessagesPost)); quiet.MentionsEntireChannel {
		t.Error("a token without the grant pinged the entire channel")
	} else if quiet.Author.Kind != accessv1.IdentityKind_IDENTITY_KIND_BOT {
		t.Errorf("author kind = %v", quiet.Author.Kind)
	}
	if m := post(tokenIdentity(bot, spaceID, authctx.MessagesPost, authctx.MessagesNotifyEntireChannel)); !m.MentionsEntireChannel || len(m.MentionUserIds) != 1 {
		t.Errorf("the grant should ping: %+v", m)
	}
	if role := memberRole(t, pool, spaceID, tokenIdentity(bot, spaceID)); role != "bot" {
		t.Errorf("bot's role = %q, want bot", role)
	}
	if member.Role != chatv1.SpaceRole_SPACE_ROLE_BOT {
		t.Errorf("bot member role = %v", member.Role)
	}
}

func TestBotMembership(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	admin := newUser(t, pool, "casey", authctx.RoleAdmin)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := sp.Msg.Space.Id
	bot := newBot(t, pool, "uptime")
	bg := context.Background()

	// AddMember is for people: a bot's spaces are set on the bot.
	if _, err := svc.AddMember(owner, connect.NewRequest(&chatv1.AddMemberRequest{SpaceId: spaceID, UserId: bot})); code(err) != connect.CodeFailedPrecondition {
		t.Errorf("AddMember with a bot: %v", err)
	}
	if err := svc.RemoveBotMember(bg, spaceID, bot); code(err) != connect.CodeNotFound {
		t.Errorf("remove a bot that isn't in: %v", err)
	}
	if err := svc.AddBotMember(bg, spaceID, bot); err != nil {
		t.Fatal(err)
	}
	if in, _ := svc.IsSpaceMember(bg, bot, spaceID); !in {
		t.Error("bot not a member after add")
	}
	if err := svc.RemoveBotMember(bg, spaceID, bot); err != nil {
		t.Fatal(err)
	}
	if in, _ := svc.IsSpaceMember(bg, bot, spaceID); in {
		t.Error("bot still a member after remove")
	}

	// A ban holds for a bot as for anyone.
	if _, err := svc.BanMember(owner, connect.NewRequest(&chatv1.BanMemberRequest{SpaceId: spaceID, UserId: bot, Reason: "noisy"})); err != nil {
		t.Fatal(err)
	}
	if err := svc.AddBotMember(bg, spaceID, bot); code(err) != connect.CodePermissionDenied {
		t.Errorf("a banned bot was added: %v", err)
	}

	// Every space, for whoever may join any: an instance admin sees the
	// space they aren't in; a member sees only their own.
	all, err := svc.ListSpaces(admin, connect.NewRequest(&chatv1.ListSpacesRequest{All: true}))
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Msg.Spaces) != 1 || all.Msg.Spaces[0].Id != spaceID {
		t.Errorf("all spaces = %+v", all.Msg.Spaces)
	}
	mine, err := svc.ListSpaces(admin, connect.NewRequest(&chatv1.ListSpacesRequest{}))
	if err != nil {
		t.Fatal(err)
	}
	if len(mine.Msg.Spaces) != 0 {
		t.Errorf("admin's own spaces = %+v", mine.Msg.Spaces)
	}
	if _, err := svc.ListSpaces(owner, connect.NewRequest(&chatv1.ListSpacesRequest{All: true})); code(err) != connect.CodePermissionDenied {
		t.Errorf("a member listed every space: %v", err)
	}
}

// botToken is a bot acting through an unbounded token with broad grants:
// the identity gate, not the credential, must hold the line.
func botToken(botID string) context.Context {
	return authctx.WithIdentity(context.Background(), authctx.Identity{
		UserID: botID, Role: authctx.RoleMember, Kind: authctx.KindBot,
		Credential: authctx.Credential{
			ID: uuid.NewString(), Kind: authctx.CredentialBotToken,
			Grants: []authctx.Action{authctx.SpacesCreate, authctx.PreferencesManage, authctx.DMsPost, authctx.MessagesPost},
		},
	})
}

func TestBotCannotWidenItself(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID := sp.Msg.Space.Id
	bot := newBot(t, pool, "uptime")
	asBot := botToken(bot)

	inv, err := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: spaceID}))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.JoinSpace(asBot, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); code(err) != connect.CodePermissionDenied {
		t.Errorf("a bot redeemed an invite: %v", err)
	}
}

// Leaving a space is a decision, not a preference: a person's token with
// preferences.manage can mute and block, and can't leave.
func TestTokenCannotLeaveASpace(t *testing.T) {
	pool := dbtest.New(t)
	svc := chat.New(pool, events.NewInProcBus(), botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	inv, _ := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
	if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
		t.Fatal(err)
	}
	beaID := authctx.UserID(bea)
	asToken := authctx.WithIdentity(context.Background(), authctx.Identity{UserID: beaID, Role: authctx.RoleMember, Kind: authctx.KindPerson,
		Credential: authctx.Credential{ID: uuid.NewString(), Kind: authctx.CredentialPersonalToken, Grants: []authctx.Action{authctx.PreferencesManage}}})
	if _, err := svc.SetSpaceMuted(asToken, connect.NewRequest(&chatv1.SetSpaceMutedRequest{SpaceId: sp.Msg.Space.Id, Muted: true})); err != nil {
		t.Errorf("a preferences token couldn't mute: %v", err)
	}
	if _, err := svc.LeaveSpace(asToken, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: sp.Msg.Space.Id})); code(err) != connect.CodePermissionDenied {
		t.Errorf("a token left a space: %v", err)
	}
	if _, err := svc.LeaveSpace(bea, connect.NewRequest(&chatv1.LeaveSpaceRequest{SpaceId: sp.Msg.Space.Id})); err != nil {
		t.Errorf("the session couldn't leave: %v", err)
	}
}

// A bot reads nothing: its own posts, a message and a thread reply, move
// none of its markers and read none of its items, and it hears no
// ChannelRead or ThreadRead for them.
func TestBotPostsReadNothing(t *testing.T) {
	pool := dbtest.New(t)
	bus := events.NewInProcBus()
	svc := chat.New(pool, bus, botDirectory{pool})
	owner := newUser(t, pool, "owner", authctx.RoleMember)
	sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: "Porch"}))
	if err != nil {
		t.Fatal(err)
	}
	spaceID, channelID := sp.Msg.Space.Id, sp.Msg.DefaultChannel.Id
	bot := newBot(t, pool, "uptime")
	if err := svc.AddBotMember(context.Background(), spaceID, bot); err != nil {
		t.Fatal(err)
	}
	asBot := tokenIdentity(bot, spaceID, authctx.MessagesRead, authctx.MessagesPost)
	root, err := svc.SendMessage(owner, connect.NewRequest(&chatv1.SendMessageRequest{ChannelId: channelID, Content: "<@u:" + bot + ":uptime> status?"}))
	if err != nil {
		t.Fatal(err)
	}
	sub := bus.Subscribe(events.UserTopic(bot))
	defer sub.Close()
	for _, req := range []*chatv1.SendMessageRequest{
		{ChannelId: channelID, Content: "all green"},
		{ChannelId: channelID, Content: "still green", ThreadRootId: root.Msg.Message.Id},
	} {
		if _, err := svc.SendMessage(asBot, connect.NewRequest(req)); err != nil {
			t.Fatal(err)
		}
	}
	var markers, unread int
	if err := pool.QueryRow(context.Background(),
		`SELECT (SELECT count(*) FROM channel_reads WHERE user_id = $1) + (SELECT count(*) FROM thread_reads WHERE user_id = $1),
		        (SELECT count(*) FROM activity_items WHERE user_id = $1 AND read_at IS NULL)`, bot).Scan(&markers, &unread); err != nil {
		t.Fatal(err)
	}
	if markers != 0 {
		t.Errorf("the bot has %d read markers, want none", markers)
	}
	if unread != 1 {
		t.Errorf("the bot's unread items = %d, want the mention", unread)
	}
	for {
		select {
		case event := <-sub.Events():
			if event.GetChannelRead() != nil || event.GetThreadRead() != nil {
				t.Errorf("the bot heard %v", event.Payload)
			}
			continue
		default:
		}
		break
	}
}
