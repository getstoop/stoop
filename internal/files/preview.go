package files

import (
	"bytes"
	"context"
	"crypto/sha256"

	"github.com/getstoop/stoop/internal/dbgen"
)

// StoreLinkPreviewImage re-encodes a fetched preview image (fit within
// LinkPreviewMaxDim, metadata stripped; an animation stays a GIF at its
// own size) and stores it as a link_preview file. ownerID is the user whose message triggered the fetch — previews
// are shared by URL, but every file has an owner. The re-encode waits
// for the decode slot, so it never runs beside a job's decode or another
// fetch's. Implements chat's PreviewImages port.
func (s *Service) StoreLinkPreviewImage(ctx context.Context, ownerID string, data []byte) (id string, width, height int, err error) {
	var fitted fittedImage
	if waitErr := s.decodeOne(ctx, func() {
		fitted, err = processImageFit(data, LinkPreviewMaxDim, keepAnimations)
	}); waitErr != nil {
		return "", 0, 0, waitErr
	}
	if err != nil {
		return "", 0, 0, err
	}
	size := int64(len(fitted.data))
	file, err := s.storeFile(ctx, KindLinkPreview, bytes.NewReader(fitted.data), size, fitted.contentType, func(id, key string) (dbgen.File, error) {
		sum := sha256.Sum256(fitted.data)
		return s.q.CreateFile(ctx, dbgen.CreateFileParams{
			ID: id, Kind: string(KindLinkPreview), OwnerID: ownerID,
			ContentType: fitted.contentType, Size: size, Sha256: sum[:], StorageKey: key, Name: "",
		})
	})
	if err != nil {
		return "", 0, 0, err
	}
	return file.ID, fitted.width, fitted.height, nil
}
