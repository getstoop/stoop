package chat_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"connectrpc.com/connect"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	"github.com/getstoop/stoop/internal/authctx"
)

// A deactivated account is put out of the voice rooms of every space it
// is in, and an unreachable sidecar changes nothing the caller sees.
func TestEvictFromVoiceLeavesEverySpace(t *testing.T) {
	pool, _, svc := newTestService(t)
	rooms := &stubRooms{}
	svc.UseVoiceRooms(rooms)

	owner := newUser(t, pool, "owner", authctx.RoleMember)
	bea := newUser(t, pool, "bea", authctx.RoleMember)
	beaID := authctx.UserID(bea)
	var want []string
	for _, name := range []string{"Porch", "Stoop"} {
		sp, err := svc.CreateSpace(owner, connect.NewRequest(&chatv1.CreateSpaceRequest{Name: name}))
		if err != nil {
			t.Fatal(err)
		}
		voice, err := svc.CreateChannel(owner, connect.NewRequest(&chatv1.CreateChannelRequest{
			SpaceId: sp.Msg.Space.Id, Name: "hangout", Kind: chatv1.ChannelKind_CHANNEL_KIND_VOICE,
		}))
		if err != nil {
			t.Fatal(err)
		}
		inv, err := svc.CreateInvite(owner, connect.NewRequest(&chatv1.CreateInviteRequest{SpaceId: sp.Msg.Space.Id}))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := svc.JoinSpace(bea, connect.NewRequest(&chatv1.JoinSpaceRequest{Code: inv.Msg.Invite.Code})); err != nil {
			t.Fatal(err)
		}
		want = append(want, voice.Msg.Channel.Id+"/"+beaID)
	}

	svc.EvictFromVoice(context.Background(), beaID)
	slices.Sort(want)
	slices.Sort(rooms.removed)
	if !slices.Equal(rooms.removed, want) {
		t.Errorf("removed %v, want %v", rooms.removed, want)
	}

	// A caller that hung up after the commit does not cancel it, and the
	// lookup and every room share one deadline.
	cancelled, hangUp := context.WithCancel(context.Background())
	hangUp()
	rooms.removed, rooms.ctxErrs = nil, nil
	svc.EvictFromVoice(cancelled, beaID)
	slices.Sort(rooms.removed)
	if !slices.Equal(rooms.removed, want) {
		t.Errorf("with the caller gone, removed %v, want %v", rooms.removed, want)
	}
	for _, err := range rooms.ctxErrs {
		if err != nil {
			t.Errorf("a room call saw a cancelled context: %v", err)
		}
	}

	rooms.removed, rooms.err = nil, errors.New("connection refused")
	svc.EvictFromVoice(context.Background(), beaID) // must return
	if len(rooms.removed) != 2 {
		t.Errorf("an unreachable sidecar stopped the sweep: %v", rooms.removed)
	}
}
