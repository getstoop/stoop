package chat

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/dbgen"
)

// The channel log (docs/architecture/channel-log.md): every write that
// changes how a message renders takes the channel's next seq and stamps
// the row with it, in the write's own transaction. The stamp comes first
// in that transaction, so every RPC transaction that writes message rows
// takes the channel row before any message row (LockChannel, a
// NextChannelSeq that is its first statement as in pin, or
// LockChannelNoKey on the membership paths below), and no two of them
// wait on each other's rows. A removal from a space is the one exception
// to "first", below. A message's activity items are written in the same
// transaction (recordActivity), and a read shares the channel row before
// it moves a marker (ShareChannel), so the items are wholly before or
// wholly after any read. The retention sweep, the one hard delete, holds the
// channel row the same way (retention_sweep.go).
//
// A transaction that holds more than one channel row takes them in id
// order: a removal from a space locks each private channel the person
// was in (lockPrivateChannelsOf), a reorder updates every channel of
// the space (ReorderChannels), and Mark all read in Activity holds each
// conversation whose marker it moves (markActivityTabRead, FOR NO KEY
// UPDATE, so a read of the same conversation waits rather than taking
// the marker and the items in the other order). Two of them taking the same rows in
// different orders would deadlock, and Postgres would fail one. The
// retention sweep holds one channel per transaction and sorts its
// channels too. So does an event with a voice room: a write to the
// event holds its channel and, FOR KEY SHARE, the room
// (lockEventChannels), and a delete of the room holds it and every
// channel whose events name it (lockChannelForDelete). Deleting a space
// is the exception: its cascade takes the channels in whatever order it
// finds them.
//
// One row may come before the channel rows: a removal from a space
// takes the departing person's own space_members row first
// (removeMember), so nobody can add them to a private channel while it
// lists theirs. It then holds those channels FOR NO KEY UPDATE
// (LockChannelNoKey), which shuts out every other writer of a channel,
// a message's alerts and a read marker included, but lets a foreign-key
// check through, so nothing that only points a new row at the channel (a
// mute, a reminder) waits on it. Adding people to a private channel and
// taking one person out of it (addMembers, removeFromChannel) hold their
// one channel the same way, for the same reason; an add against a space delete is among the
// accepted cases below. After the locks the removal waits only on rows
// its own statements and cascade take: the person's activity items, channel memberships and
// group memberships, and, for a bot, credential_bounds (auth's): each of
// its tokens' bound names the membership row and goes with it. A mint
// writing a bound checks that row by foreign key, which a removal holding
// it makes the mint wait for, and then fail; nothing in auth holds a
// bound and then waits on a membership. Whoever holds one of those must not then wait on a
// departing person's membership. Saving a group (UpdateGroup) is the
// one writer of those rows that also checks memberships, so it writes
// only the difference, never touching a member who stays, and adds its
// new members (each a membership check) before it deletes any row, so
// it holds none of them while it waits. Nothing else may take a row
// before the channel rows.
//
// Accepted, each failing one transaction whole with a deadlock error:
//   - Between the removal listing a channel and locking it (which
//     includes waiting on its lower-id channels), the person is taken
//     out of it and added straight back. The re-add waits on the
//     membership; the removal waits on the channel.
//   - A space delete against anything that holds a channel or group row
//     and then checks a membership, or holds channels in another order:
//     a reorder, an add to a private channel, a group save. The delete's
//     cascade takes memberships, channels and groups in its own order.
//   - A space delete against a message that alerts someone: the items
//     point at the space, so the send checks that row while it holds the
//     channel, and the delete holds it while its cascade reaches the
//     channel.
//   - A space delete against an invite join that welcomes someone: the
//     join holds the landing channel and then checks the space and its
//     invite, which the delete holds while its cascade reaches the
//     channel.
//   - A ban whose removal is the one that fails: BanMember commits the
//     ban first, so the person is banned but still a member; the caller
//     gets the error, and banning again finishes it.
// A space delete against a removal does not deadlock: the cascade
// reaches space_members before channels, and waits on the membership.

// errMessageGone is the row to stamp no longer existing. It rolls the
// transaction back, so the position it took is not spent. stampMessage
// wraps it as NotFound, a fresh connect error per call since one carries
// mutable headers; callers match it with errors.Is.
var errMessageGone = errors.New("message not found")

// errUnchanged is a write that found nothing to change, returned from
// inside a transaction so the position it took is not spent.
var errUnchanged = errors.New("nothing changed")

// stampMessage gives messageID the channel's next log position and
// returns it.
func stampMessage(ctx context.Context, qtx *dbgen.Queries, channelID, messageID string) (int64, error) {
	seq, err := qtx.NextChannelSeq(ctx, channelID)
	if err != nil {
		return 0, fmt.Errorf("next channel seq: %w", err)
	}
	stamped, err := qtx.StampMessageSeq(ctx, dbgen.StampMessageSeqParams{ID: messageID, Seq: seq})
	if err != nil {
		return 0, fmt.Errorf("stamp message seq: %w", err)
	}
	if stamped == 0 {
		return 0, connect.NewError(connect.CodeNotFound, errMessageGone)
	}
	return seq, nil
}
