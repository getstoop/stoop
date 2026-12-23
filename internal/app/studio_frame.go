package app

import (
	"crypto/rand"
	_ "embed"
	"encoding/base64"
	"net/http"
	"strings"
)

// This is a fixed bootstrap, never an endpoint serving generated source.
// The sandbox is enforced by both the HTTP response and the iframe element.
// The parent Stoop page keeps its original script and frame restrictions.
//
//go:embed studio_frame.html
var studioFrameHTML string

func serveStudioFrame(w http.ResponseWriter, r *http.Request) {
	var token [24]byte
	rand.Read(token[:])
	nonce := base64.StdEncoding.EncodeToString(token[:])
	headers := w.Header()
	headers.Set("Content-Type", "text/html; charset=utf-8")
	headers.Set("Cache-Control", "no-store")
	headers.Set("Referrer-Policy", "no-referrer")
	headers.Set("X-Frame-Options", "SAMEORIGIN")
	headers.Set("Permissions-Policy", "camera=(), microphone=(), display-capture=(), geolocation=(), payment=(), usb=(), serial=(), midi=(), clipboard-read=(), clipboard-write=(), fullscreen=(), autoplay=()")
	headers.Set("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; frame-src 'none'; object-src 'none'; worker-src 'none'; connect-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:")
	_, _ = w.Write([]byte(strings.ReplaceAll(studioFrameHTML, "__SCRIPT_NONCE__", nonce)))
}
