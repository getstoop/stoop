package files

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"net/http"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/dbgen"
)

// A custom emoji's image. The list is chat's; the bytes are stored here.
// See docs/architecture/files.md → Custom emoji.

// The limits on an emoji's image, in one place while they are settled.
const (
	// MaxEmojiUploadBytes caps what an emoji upload may send.
	MaxEmojiUploadBytes = 1 << 20
	// EmojiSize is the square an emoji is fitted within, its shape kept.
	EmojiSize = 128
	// MaxAnimatedEmojiBytes caps an animated emoji's GIF once re-encoded.
	MaxAnimatedEmojiBytes = 256 << 10
)

// emojiAnimations fits an animated emoji within EmojiSize and stops at
// MaxAnimatedEmojiBytes.
var emojiAnimations = animationPolicy{scale: true, maxBytes: MaxAnimatedEmojiBytes}

// What a person reads beside the form when their image is refused.
var (
	errEmojiNoImage       = errors.New("Choose an image.")
	errEmojiTooLarge      = fmt.Errorf("That image is over %d MB.", MaxEmojiUploadBytes>>20)
	errEmojiNotAnImage    = errors.New("That isn’t a PNG, JPEG, GIF or WebP image.")
	errEmojiAnimatedWebP  = errors.New("Animated WebP isn’t supported. Use a GIF instead.")
	errEmojiHuge          = errors.New("That image is too large to resize. Try a smaller one.")
	errEmojiLongAnimation = fmt.Errorf("That animation is over %d KB once resized. Try a shorter one.", MaxAnimatedEmojiBytes>>10)
)

// StoreEmojiImage re-encodes an upload as a custom emoji and stores it:
// a PNG fitted within EmojiSize, or an animated GIF fitted the same way
// and a PNG of its first frame, the still. It runs in the request, in the
// process's one decode slot, so a refusal reaches the person at once;
// a refusal is InvalidArgument about the image field. Implements chat's
// EmojiImages port.
func (s *Service) StoreEmojiImage(ctx context.Context, ownerID string, data []byte) (fileID, stillFileID string, err error) {
	switch {
	case len(data) == 0:
		return "", "", imageRefusal(errEmojiNoImage)
	case len(data) > MaxEmojiUploadBytes:
		return "", "", imageRefusal(errEmojiTooLarge)
	case http.DetectContentType(data) == "image/webp" && webpAnimated(data):
		return "", "", imageRefusal(errEmojiAnimatedWebP)
	}
	var fitted fittedImage
	var still []byte
	if waitErr := s.decodeOne(ctx, func() {
		fitted, err = processImageFit(data, EmojiSize, emojiAnimations)
		if err == nil && fitted.first != nil {
			still, err = writePNG(fitted.first)
		}
	}); waitErr != nil {
		return "", "", waitErr
	}
	switch {
	case errors.Is(err, errNotAnImage):
		return "", "", imageRefusal(errEmojiNotAnImage)
	case errors.Is(err, errHugeImage):
		return "", "", imageRefusal(errEmojiHuge)
	case errors.Is(err, errLongAnimation):
		return "", "", imageRefusal(errEmojiLongAnimation)
	case err != nil:
		return "", "", err
	}
	stored, err := s.storeEmojiFile(ctx, ownerID, fitted.data, fitted.contentType)
	if err != nil {
		return "", "", err
	}
	if still == nil {
		return stored.ID, "", nil
	}
	storedStill, err := s.storeEmojiFile(ctx, ownerID, still, "image/png")
	if err != nil {
		s.deleteFile(ctx, stored.ID, stored.StorageKey)
		return "", "", err
	}
	return stored.ID, storedStill.ID, nil
}

func imageRefusal(err error) error {
	return apierr.Field(connect.CodeInvalidArgument, "image", err)
}

// storeEmojiFile stores one of an emoji's files under the quota.
func (s *Service) storeEmojiFile(ctx context.Context, ownerID string, data []byte, contentType string) (dbgen.File, error) {
	size := int64(len(data))
	file, err := s.storeFile(ctx, KindEmoji, bytes.NewReader(data), size, contentType, func(id, key string) (dbgen.File, error) {
		sum := sha256.Sum256(data)
		return s.recordFile(ctx, dbgen.CreateFileParams{
			ID: id, Kind: string(KindEmoji), OwnerID: ownerID,
			ContentType: contentType, Size: size, Sha256: sum[:], StorageKey: key, Name: "",
		})
	})
	return file, quotaError(err)
}
