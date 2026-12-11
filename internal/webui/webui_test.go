package webui

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestCachingHeaders(t *testing.T) {
	h := handler(fstest.MapFS{
		"index.html":             {Data: []byte("<html>v1</html>")},
		"manifest.webmanifest":   {Data: []byte("{}")},
		"assets/index-abc123.js": {Data: []byte("console.log(1)")},
		"favicon.svg":            {Data: []byte("<svg/>")},
	})
	get := func(path string, hdr map[string]string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// index.html and the SPA fallback: always revalidate, with an ETag.
	for _, p := range []string{"/", "/index.html", "/s/some/client/route"} {
		rec := get(p, nil)
		if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-cache" || rec.Header().Get("ETag") == "" {
			t.Errorf("%s: code=%d cache-control=%q etag=%q", p, rec.Code, rec.Header().Get("Cache-Control"), rec.Header().Get("ETag"))
		}
		if rec.Body.String() != "<html>v1</html>" {
			t.Errorf("%s: body = %q", p, rec.Body.String())
		}
	}
	etag := get("/", nil).Header().Get("ETag")
	if rec := get("/", map[string]string{"If-None-Match": etag}); rec.Code != http.StatusNotModified {
		t.Errorf("revalidation with the current ETag should be 304, got %d", rec.Code)
	}
	if rec := get("/", map[string]string{"If-None-Match": `"stale"`}); rec.Code != 200 {
		t.Errorf("revalidation with a stale ETag should serve the page, got %d", rec.Code)
	}

	// A new build changes the ETag.
	h2 := handler(fstest.MapFS{"index.html": {Data: []byte("<html>v2</html>")}})
	rec := httptest.NewRecorder()
	h2.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Header().Get("ETag") == etag {
		t.Error("ETag must change when index.html changes")
	}

	// Hashed assets are immutable; other root files revalidate.
	if rec := get("/assets/index-abc123.js", nil); rec.Code != 200 || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("asset: code=%d cache-control=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}
	if rec := get("/manifest.webmanifest", nil); rec.Code != 200 || rec.Header().Get("Content-Type") != "application/manifest+json" || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("manifest: code=%d content-type=%q cache-control=%q", rec.Code, rec.Header().Get("Content-Type"), rec.Header().Get("Cache-Control"))
	}
	if rec := get("/favicon.svg", nil); rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("root file: code=%d cache-control=%q", rec.Code, rec.Header().Get("Cache-Control"))
	}

	// No embedded build at all: the plain-text hint, not a crash.
	h3 := handler(fstest.MapFS{})
	rec = httptest.NewRecorder()
	h3.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "text/plain; charset=utf-8" {
		t.Errorf("no build: code=%d type=%q", rec.Code, rec.Header().Get("Content-Type"))
	}
}

func TestStaticFileValidators(t *testing.T) {
	served := handler(fstest.MapFS{
		"index.html":             {Data: []byte("<html>v1</html>")},
		"manifest.webmanifest":   {Data: []byte("{}")},
		"favicon.svg":            {Data: []byte("<svg/>")},
		"denoise/model.bin":      {Data: []byte("0123456789")},
		"assets/index-abc123.js": {Data: []byte("console.log(1)")},
	})
	do := func(method, path string, hdr map[string]string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		for name, value := range hdr {
			req.Header.Set(name, value)
		}
		rec := httptest.NewRecorder()
		served.ServeHTTP(rec, req)
		return rec
	}
	get := func(path string, hdr map[string]string) *httptest.ResponseRecorder {
		return do(http.MethodGet, path, hdr)
	}

	// A file outside assets/ carries an ETag, the same one every time.
	first := get("/favicon.svg", nil)
	etag := first.Header().Get("ETag")
	if first.Code != 200 || etag == "" || first.Body.String() != "<svg/>" {
		t.Fatalf("root file: code=%d etag=%q body=%q", first.Code, etag, first.Body.String())
	}
	if again := get("/favicon.svg", nil).Header().Get("ETag"); again != etag {
		t.Errorf("ETag changed between requests: %q then %q", etag, again)
	}

	// Revalidation with the current tag: 304, no body, still no-cache.
	rec := get("/favicon.svg", map[string]string{"If-None-Match": etag})
	if rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Errorf("current ETag: code=%d body=%q, want 304 and no body", rec.Code, rec.Body.String())
	}
	if rec.Header().Get("ETag") != etag || rec.Header().Get("Cache-Control") != "no-cache" {
		t.Errorf("304: etag=%q cache-control=%q", rec.Header().Get("ETag"), rec.Header().Get("Cache-Control"))
	}
	// A tag from another build: the file in full.
	rec = get("/favicon.svg", map[string]string{"If-None-Match": `"stale"`})
	if rec.Code != 200 || rec.Body.String() != "<svg/>" {
		t.Errorf("stale ETag: code=%d body=%q", rec.Code, rec.Body.String())
	}

	// Different files, different tags; a file in a directory has one too.
	manifest := get("/manifest.webmanifest", nil).Header().Get("ETag")
	model := get("/denoise/model.bin", nil).Header().Get("ETag")
	if manifest == "" || model == "" || manifest == etag || model == etag || manifest == model {
		t.Errorf("ETags should differ: favicon=%q manifest=%q model=%q", etag, manifest, model)
	}
	if rec := get("/denoise/model.bin", map[string]string{"If-None-Match": model}); rec.Code != http.StatusNotModified || rec.Body.Len() != 0 {
		t.Errorf("model revalidation: code=%d body=%q", rec.Code, rec.Body.String())
	}

	// Range and HEAD still work, and carry the tag.
	rec = get("/denoise/model.bin", map[string]string{"Range": "bytes=2-4"})
	if rec.Code != http.StatusPartialContent || rec.Body.String() != "234" || rec.Header().Get("ETag") != model {
		t.Errorf("range: code=%d body=%q etag=%q", rec.Code, rec.Body.String(), rec.Header().Get("ETag"))
	}
	rec = get("/denoise/model.bin", map[string]string{"Range": "bytes=2-4", "If-Range": `"stale"`})
	if rec.Code != 200 || rec.Body.String() != "0123456789" {
		t.Errorf("range against a stale If-Range: code=%d body=%q, want the whole file", rec.Code, rec.Body.String())
	}
	rec = do(http.MethodHead, "/denoise/model.bin", nil)
	if rec.Code != 200 || rec.Body.Len() != 0 || rec.Header().Get("Content-Length") != "10" || rec.Header().Get("ETag") != model {
		t.Errorf("HEAD: code=%d body=%q length=%q etag=%q", rec.Code, rec.Body.String(), rec.Header().Get("Content-Length"), rec.Header().Get("ETag"))
	}
	if rec := do(http.MethodHead, "/denoise/model.bin", map[string]string{"If-None-Match": model}); rec.Code != http.StatusNotModified {
		t.Errorf("HEAD with the current ETag: code=%d, want 304", rec.Code)
	}

	// Hashed assets are unchanged: immutable, no tag, never a 304.
	rec = get("/assets/index-abc123.js", map[string]string{"If-None-Match": etag})
	if rec.Code != 200 || rec.Header().Get("ETag") != "" || rec.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Errorf("asset: code=%d etag=%q cache-control=%q", rec.Code, rec.Header().Get("ETag"), rec.Header().Get("Cache-Control"))
	}

	// The page keeps its own tag, and an unknown path is still the page.
	page := get("/", nil)
	missing := get("/denoise/missing.bin", nil)
	if page.Header().Get("ETag") == "" || missing.Code != 200 || missing.Body.String() != "<html>v1</html>" || missing.Header().Get("ETag") != page.Header().Get("ETag") {
		t.Errorf("missing path: code=%d body=%q etag=%q, page etag=%q", missing.Code, missing.Body.String(), missing.Header().Get("ETag"), page.Header().Get("ETag"))
	}

	// A directory is not a file to tag.
	if rec := get("/denoise", nil); rec.Header().Get("ETag") != "" {
		t.Errorf("directory: code=%d etag=%q, want no ETag", rec.Code, rec.Header().Get("ETag"))
	}
}
