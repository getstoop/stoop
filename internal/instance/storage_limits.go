package instance

import (
	"context"
	"errors"
	"fmt"

	"connectrpc.com/connect"

	instancev1 "github.com/getstoop/stoop/gen/stoop/instance/v1"
	"github.com/getstoop/stoop/internal/apierr"
	"github.com/getstoop/stoop/internal/text"
)

const (
	// keyStorageQuota caps total upload storage in bytes; absent or 0 is
	// unlimited. Read by the files module through its Policy port.
	keyStorageQuota = "storage_quota_bytes"
	// keyMaxUpload caps one uploaded file in bytes; absent or 0 means the
	// operator set none and the files module's default applies.
	keyMaxUpload = "max_upload_bytes"
)

// StorageQuotaBytes implements files.Policy: the upload cap, 0 = unlimited.
func (s *Service) StorageQuotaBytes(ctx context.Context) (int64, error) {
	return readSettingOr(ctx, s, keyStorageQuota, int64(0))
}

// UseDefaultMaxUpload supplies the per-file cap the files module applies
// when the operator set none, so the status can report it. It is not a
// limit on what they may save.
func (s *Service) UseDefaultMaxUpload(n int64) { s.defaultMaxUpload = n }

// UseUploadPartBytes supplies the files module's part size for a chunked
// upload, which the status publishes so clients need no constant.
func (s *Service) UseUploadPartBytes(n int64) { s.uploadPartBytes = n }

// MaxUploadBytes implements files.Policy: the operator's cap on one file,
// 0 = they set none (the caller's own default then applies).
func (s *Service) MaxUploadBytes(ctx context.Context) (int64, error) {
	return readSettingOr(ctx, s, keyMaxUpload, int64(0))
}

// maxUploadInForce resolves the setting the way the files module does:
// the operator's number, or the default when they set none. It is what
// the status reports, so clients measure a file against the cap an upload
// will meet.
func (s *Service) maxUploadInForce(ctx context.Context) (int64, error) {
	n, err := s.MaxUploadBytes(ctx)
	if err != nil {
		return 0, err
	}
	if n <= 0 {
		return s.defaultMaxUpload, nil
	}
	return n, nil
}

// stageStorageLimits validates a save of the storage quota and the
// per-file cap together, since each bounds the other.
func (s *Service) stageStorageLimits(ctx context.Context, msg *instancev1.UpdateSettingsRequest, save *settingSave) error {
	quota, err := s.StorageQuotaBytes(ctx)
	if err != nil {
		return err
	}
	if requested := msg.StorageQuotaBytes; requested != nil {
		if *requested < 0 {
			return apierr.Field(connect.CodeInvalidArgument, "storage_quota_bytes", errors.New("the storage limit must be 0 (no limit) or more"))
		}
		quota = *requested
		save.write(keyStorageQuota, *requested)
	}
	if msg.MaxUploadBytes != nil {
		perFile := *msg.MaxUploadBytes
		if perFile < 0 {
			return apierr.Field(connect.CodeInvalidArgument, "max_upload_bytes", errors.New("the size per file must be 0 (the default) or more"))
		}
		// A per-file cap above the total storage limit is a limit that can
		// never be reached. Judged against the quota in this request when
		// it sets one.
		if quota > 0 && perFile > quota {
			return apierr.Field(connect.CodeInvalidArgument, "max_upload_bytes",
				fmt.Errorf("the size per file is more than the upload storage limit of %s", text.FormatBytes(quota)))
		}
		save.write(keyMaxUpload, perFile)
	}
	return nil
}
