package app

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestStudioFrame(t *testing.T) {
	h := securityHeaders(http.HandlerFunc(serveStudioFrame), nil)
	last := ""
	for range 2 {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/studio-runtime.html", nil))
		csp := w.Header().Get("Content-Security-Policy")
		for _, required := range []string{"sandbox allow-scripts;", "frame-ancestors 'self'", "default-src 'none'", "connect-src 'none'", "worker-src 'none'", "frame-src 'none'", "form-action 'none'"} {
			if !strings.Contains(csp, required) {
				t.Errorf("missing %s", required)
			}
		}
		prefix := "script-src 'nonce-"
		src := strings.TrimSpace(scriptDirective(csp))
		nonce := strings.TrimSuffix(strings.TrimPrefix(src, prefix), "'")
		if nonce == "" || nonce == last || src != prefix+nonce+"'" || !strings.Contains(w.Body.String(), `<script nonce="`+nonce+`">`) {
			t.Fatal("missing or reused bootstrap nonce")
		}
		last = nonce
		if strings.Contains(csp, "allow-same-origin") || w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
			t.Fatal("frame isolation headers missing")
		}
	}
}
