// Package webui serves the embedded single-page app. Vite writes the
// bundles with content hashes in their names, so the caching rule is the
// standard one for SPAs: index.html must be revalidated on every load
// (otherwise a tab keeps running the previous build after an upgrade, or
// points at bundles that no longer exist), and the hashed assets may be
// cached forever because a new build references new names. Every other
// file in the build (icons, the manifest, large files a feature fetches
// by a fixed name) is revalidated as well, against an ETag of its
// content, so a browser that already holds the file is answered with a
// 304 instead of the bytes again.
package webui

import (
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"io"
	"io/fs"
	"mime"
	"net/http"
	"strings"
	"sync"
	"time"
)

//go:embed all:dist
var distFS embed.FS

// Handler serves the embedded build.
func Handler() http.Handler {
	sub, err := fs.Sub(distFS, "dist")
	if err != nil {
		panic(err) // embed layout is fixed at compile time
	}
	return handler(sub)
}

func handler(sub fs.FS) http.Handler {
	// Not in Go's built-in table, and a browser expects it for the
	// web app manifest.
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
	files := http.FileServerFS(sub)
	index, _ := fs.ReadFile(sub, "index.html")
	var indexETag string
	if index != nil {
		sum := sha256.Sum256(index)
		indexETag = etagOf(sum[:])
	}
	// ETags of the other revalidated files, by path. Each is worked out
	// on the file's first request, not at start-up: some of these files
	// are megabytes, and the build cannot change while the process runs.
	var etags sync.Map
	etagFor := func(path string, file fs.File) string {
		if cached, ok := etags.Load(path); ok {
			return cached.(string)
		}
		// A directory has no content to tag; the file server answers
		// for it as it always has.
		if info, err := file.Stat(); err != nil || info.IsDir() {
			return ""
		}
		digest := sha256.New()
		if _, err := io.Copy(digest, file); err != nil {
			return ""
		}
		// Two first requests may both hash the file; they agree.
		etag := etagOf(digest.Sum(nil))
		etags.Store(path, etag)
		return etag
	}
	serveIndex := func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Cache-Control", "no-cache")
		h.Set("ETag", indexETag)
		h.Set("Content-Type", "text/html; charset=utf-8")
		// ServeContent answers If-None-Match with 304 for us.
		http.ServeContent(w, r, "index.html", time.Time{}, bytes.NewReader(index))
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path != "" && path != "index.html" {
			if f, err := sub.Open(path); err == nil {
				if strings.HasPrefix(path, "assets/") {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				} else {
					w.Header().Set("Cache-Control", "no-cache")
					// An embedded file has no modification time, so the
					// file server sends no validator of its own. With
					// the ETag already set it answers If-None-Match
					// with 304, as ServeContent does for index.html.
					if etag := etagFor(path, f); etag != "" {
						w.Header().Set("ETag", etag)
					}
				}
				_ = f.Close()
				files.ServeHTTP(w, r)
				return
			}
		}
		// SPA fallback: unknown paths get index.html so client-side routes
		// survive a refresh.
		if index != nil {
			serveIndex(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte("Stoop server is running. This build has no embedded web UI — run `make build` to embed it, or use the Vite dev server.\n"))
	})
}

// etagOf is the strong ETag for content with the SHA-256 sum given.
func etagOf(sum []byte) string {
	return `"` + hex.EncodeToString(sum[:8]) + `"`
}
