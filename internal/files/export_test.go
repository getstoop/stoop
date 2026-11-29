package files

import "time"

// JPEGWithOrientation hands the orientation tests' JPEG builder to the
// files_test package.
var JPEGWithOrientation = jpegWithOrientation

// UploadIsFree reports whether no request holds the chunked upload's
// lock.
func (s *Service) UploadIsFree(id string) bool {
	state, free := s.uploads.tryAcquire(id)
	if free {
		s.uploads.release(state)
	}
	return free
}

// UseUploadIdle overrides how long an upload's body may send nothing.
func (s *Service) UseUploadIdle(idle time.Duration) { s.uploadIdle = idle }
