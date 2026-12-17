package chat

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"connectrpc.com/connect"
	"github.com/jackc/pgx/v5"

	chatv1 "github.com/getstoop/stoop/gen/stoop/chat/v1"
	realtimev1 "github.com/getstoop/stoop/gen/stoop/realtime/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/authctx"
	"github.com/getstoop/stoop/internal/dbgen"
	"github.com/getstoop/stoop/internal/events"
)

// Link previews: see docs/architecture/messaging.md → Link previews.

// LinkMeta is what the Unfurler port returns for a URL.
type LinkMeta struct {
	Title       string
	Description string
	SiteName    string
	Image       []byte
}

// Unfurler fetches a URL's preview metadata; backed by internal/unfurl,
// wired in internal/app. nil disables link previews.
type Unfurler interface {
	Fetch(ctx context.Context, url string) (LinkMeta, error)
}

// PreviewImages stores a preview image; backed by the files module.
type PreviewImages interface {
	StoreLinkPreviewImage(ctx context.Context, ownerID string, data []byte) (id string, width, height int, err error)
}

// UnfurlOptions tune the worker. Inline runs fetches synchronously in the
// sending request — for tests, so a send returns with previews attached.
// Enabled is asked once per send or edit; nil means always on.
type UnfurlOptions struct {
	Inline  bool
	Enabled func(ctx context.Context) (bool, error)
}

// UseUnfurler enables link previews.
func (s *Service) UseUnfurler(u Unfurler, images PreviewImages, opts UnfurlOptions) {
	s.unfurler, s.previewImages, s.unfurlOpts = u, images, opts
	s.unfurlSem = make(chan struct{}, 4)
}

// linkPreviewsOn reports whether this message's links get previews. A
// setting that can't be read means none, never a failed send.
func (s *Service) linkPreviewsOn(ctx context.Context) bool {
	if s.unfurler == nil {
		return false
	}
	if s.unfurlOpts.Enabled == nil {
		return true
	}
	enabled, err := s.unfurlOpts.Enabled(ctx)
	if err != nil {
		slog.Default().Warn("could not read the link preview setting", "err", err)
	}
	return err == nil && enabled
}

const (
	maxLinksPerMessage = 3
	// previewMaxAge is how long a cached preview is trusted before the
	// next message linking the URL refetches it.
	previewMaxAge = 7 * 24 * time.Hour
	unfurlTimeout = 20 * time.Second
)

// extractLinks finds the distinct http(s) URLs in message content, in
// order of appearance: the link nodes of the same parse the client renders
// from, so code is skipped and a URL ends where the client's does.
func extractLinks(content string) []string {
	seen := map[string]bool{}
	var out []string
	var walk func(nodes []inlineNode)
	walk = func(nodes []inlineNode) {
		for _, n := range nodes {
			switch n.kind {
			case inlineLink:
				if seen[n.text] || len(n.text) > 2048 {
					continue
				}
				seen[n.text] = true
				out = append(out, n.text)
			case inlineStyled:
				walk(n.children)
			}
		}
	}
	for _, b := range parseMarkdown(content) {
		for _, l := range b.lines {
			walk(l)
		}
		for _, it := range b.items {
			walk(it)
		}
	}
	return out
}

// recordLinks replaces a message's link rows (within the caller's
// transaction) and returns the URLs that still need fetching: the first
// maxLinksPerMessage get previews. A card dismissed before an edit stays
// dismissed, and isn't fetched again, past the cap too; the caller holds
// the message row, so no dismissal lands in between (DismissLinkPreview).
func (s *Service) recordLinks(ctx context.Context, q *dbgen.Queries, messageID string, urls []string) ([]string, error) {
	dismissedURLs, err := q.ListDismissedMessageLinks(ctx, messageID)
	if err != nil {
		return nil, err
	}
	if err := q.DeleteMessageLinks(ctx, messageID); err != nil {
		return nil, err
	}
	var stale []string
	for i, u := range urls {
		dismissed := slices.Contains(dismissedURLs, u)
		if i >= maxLinksPerMessage && !dismissed {
			continue
		}
		if err := q.EnsureLinkPreview(ctx, u); err != nil {
			return nil, err
		}
		if err := q.InsertMessageLink(ctx, dbgen.InsertMessageLinkParams{MessageID: messageID, Position: int32(i), Url: u, Dismissed: dismissed}); err != nil {
			return nil, err
		}
		if dismissed {
			continue
		}
		p, err := q.GetLinkPreview(ctx, u)
		if err != nil {
			return nil, err
		}
		if p.State == "pending" || p.FetchedAt == nil || time.Since(*p.FetchedAt) > previewMaxAge {
			stale = append(stale, u)
		}
	}
	return stale, nil
}

// dropRemovedLinks deletes the link rows an edit took out of a message.
// For an edit made while previews are off: nothing new is recorded, a
// card must not outlive its link, and a dismissal stays with its link.
func (s *Service) dropRemovedLinks(ctx context.Context, queries *dbgen.Queries, messageID string, urls []string) error {
	if urls == nil {
		// A nil list is NULL to Postgres, which would match nothing.
		urls = []string{}
	}
	return queries.DeleteMessageLinksExcept(ctx, dbgen.DeleteMessageLinksExceptParams{MessageID: messageID, Urls: urls})
}

// DismissLinkPreview hides one link's card on a message: an outside
// preview, or the client's own card for a link to a message here. Who may
// is DeleteMessage's rule: the author, or a moderator outside DMs.
func (s *Service) DismissLinkPreview(ctx context.Context, req *connect.Request[chatv1.DismissLinkPreviewRequest]) (*connect.Response[chatv1.DismissLinkPreviewResponse], error) {
	msg, err := s.q.GetMessage(ctx, req.Msg.MessageId)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "message")
	}
	channel, err := s.q.GetChannel(ctx, msg.ChannelID)
	if err != nil {
		return nil, apierr.NotFoundOr(err, "channel")
	}
	if msg.AuthorID != authctx.UserID(ctx) {
		if isDM(channel) {
			return nil, connect.NewError(connect.CodePermissionDenied,
				errors.New("you can only dismiss previews on your own messages"))
		}
		if err := s.requireOnMessageIn(ctx, channel, authctx.MessagesModerate); err != nil {
			return nil, err
		}
	} else if err := requireChannelAction(ctx, channel, authctx.MessagesPost, authctx.DMsPost); err != nil {
		return nil, err
	} else if err := s.requireChannelMember(ctx, channel.ID); err != nil {
		return nil, err
	}
	if err := refuseSystemRow(msg); err != nil {
		return nil, err
	}
	// The stamp holds the message row: an edit reads the dismissed links
	// and rebuilds the rows while holding it, and would otherwise put back
	// a card dismissed in between.
	err = s.inTx(ctx, func(qtx *dbgen.Queries) error {
		if _, err := stampMessage(ctx, qtx, channel.ID, msg.ID); err != nil {
			return err
		}
		dismissed, err := qtx.DismissMessageLink(ctx, dbgen.DismissMessageLinkParams{MessageID: msg.ID, Url: req.Msg.Url})
		if err != nil || dismissed > 0 {
			return err
		}
		// No row: a link sent while previews were off, or past the cap.
		// Read under the stamp, so an edit can't have taken it out since.
		current, err := qtx.GetMessage(ctx, msg.ID)
		if err != nil {
			return err
		}
		if !slices.Contains(extractLinks(current.Content), req.Msg.Url) {
			return errUnchanged
		}
		if err := qtx.EnsureLinkPreview(ctx, req.Msg.Url); err != nil {
			return err
		}
		return qtx.DismissUnrecordedMessageLink(ctx, dbgen.DismissUnrecordedMessageLinkParams{MessageID: msg.ID, Url: req.Msg.Url})
	})
	if errors.Is(err, errUnchanged) {
		return nil, connect.NewError(connect.CodeNotFound, errors.New("the message has no preview for that link"))
	}
	if err != nil {
		return nil, err
	}
	s.republish(ctx, msg.ID, channel.ID)
	return connect.NewResponse(&chatv1.DismissLinkPreviewResponse{}), nil
}

// unfurlLater fetches the given URLs and then republishes the message.
// Nothing here can fail the send: errors are logged and the URL is
// marked failed so it isn't retried on every message.
func (s *Service) unfurlLater(messageID, ownerID, channelID string, urls []string) {
	if s.unfurler == nil || len(urls) == 0 {
		return
	}
	work := func() {
		ctx, cancel := context.WithTimeout(context.Background(), unfurlTimeout*time.Duration(len(urls)))
		defer cancel()
		for _, u := range urls {
			s.fetchPreview(ctx, u, ownerID)
		}
		if err := s.stampPreviewed(ctx, channelID, messageID); err != nil {
			if !errors.Is(err, errMessageGone) {
				slog.Default().Warn("could not stamp message after previews", "message_id", messageID, "err", err)
			}
			return
		}
		s.republish(ctx, messageID, channelID)
	}
	if s.unfurlOpts.Inline {
		work()
		return
	}
	go func() {
		s.unfurlSem <- struct{}{}
		defer func() { <-s.unfurlSem }()
		work()
	}()
}

func (s *Service) fetchPreview(ctx context.Context, url, ownerID string) {
	log := slog.Default().With("url", url)
	meta, err := s.unfurler.Fetch(ctx, url)
	params := dbgen.SetLinkPreviewParams{Url: url, State: "failed"}
	if err == nil {
		params.State, params.Title, params.Description, params.SiteName = "ok", meta.Title, meta.Description, meta.SiteName
		if len(meta.Image) > 0 && s.previewImages != nil {
			if id, w, h, ierr := s.previewImages.StoreLinkPreviewImage(ctx, ownerID, meta.Image); ierr == nil {
				params.ImageFileID = &id
				params.ImageWidth, params.ImageHeight = int32(w), int32(h)
			} else {
				log.Debug("link preview image dropped", "err", ierr)
			}
		}
		if params.Title == "" && params.ImageFileID == nil {
			params.State = "failed"
		}
	} else {
		log.Debug("link preview failed", "err", err)
	}
	if err := s.q.SetLinkPreview(ctx, params); err != nil {
		log.Warn("could not save link preview", "err", err)
	}
}

// stampPreviewed takes the message's next log position once its previews
// are in: the cards are part of the row as a client sees it. A message
// deleted meanwhile has no cards: the stamp rolls back as errMessageGone
// and the position is not spent.
func (s *Service) stampPreviewed(ctx context.Context, channelID, messageID string) error {
	return s.inTx(ctx, func(qtx *dbgen.Queries) error {
		seq, err := qtx.NextChannelSeq(ctx, channelID)
		if err != nil {
			return fmt.Errorf("next channel seq: %w", err)
		}
		stamped, err := qtx.StampLiveMessageSeq(ctx, dbgen.StampLiveMessageSeqParams{ID: messageID, Seq: seq})
		if err != nil {
			return fmt.Errorf("stamp message seq: %w", err)
		}
		if stamped == 0 {
			return connect.NewError(connect.CodeNotFound, errMessageGone)
		}
		return nil
	})
}

// republish sends the message, now with previews, as MessageUpdated.
func (s *Service) republish(ctx context.Context, messageID, channelID string) {
	row, err := s.q.GetMessage(ctx, messageID)
	if errors.Is(err, pgx.ErrNoRows) {
		return // deleted meanwhile
	}
	var channel dbgen.Channel
	if err == nil {
		channel, err = s.q.GetChannel(ctx, channelID)
	}
	var msg *chatv1.Message
	if err == nil {
		msg, err = s.loadMessage(ctx, row.ID, spaceOf(channel))
	}
	if err != nil {
		slog.Default().Warn("could not reload message for previews", "message_id", messageID, "err", err)
		return
	}
	s.publishChannel(ctx, channel, events.Stamp(&realtimev1.ServerEvent{
		Payload: &realtimev1.ServerEvent_MessageUpdated{MessageUpdated: msg},
	}))
}

// messageLinks is what a message carries about its links.
type messageLinks struct {
	previews  []*chatv1.LinkPreview
	dismissed []string
}

// linkPreviewsByMessage loads fetched previews and dismissed links for a
// set of messages.
func (s *Service) linkPreviewsByMessage(ctx context.Context, messageIDs []string) (map[string]messageLinks, error) {
	if len(messageIDs) == 0 {
		return nil, nil
	}
	rows, err := s.q.ListLinkPreviewsForMessages(ctx, messageIDs)
	if err != nil {
		return nil, err
	}
	out := map[string]messageLinks{}
	for _, r := range rows {
		links := out[r.MessageID]
		if r.Dismissed {
			links.dismissed = append(links.dismissed, r.Url)
			out[r.MessageID] = links
			continue
		}
		p := &chatv1.LinkPreview{
			Url: r.Url, Title: r.Title, Description: r.Description, SiteName: r.SiteName,
			ImageWidth: r.ImageWidth, ImageHeight: r.ImageHeight,
		}
		if r.ImageFileID != nil {
			p.ImageFileId = *r.ImageFileID
		}
		links.previews = append(links.previews, p)
		out[r.MessageID] = links
	}
	return out, nil
}
