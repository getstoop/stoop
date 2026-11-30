package app_test

import (
	"bytes"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// uploads sends one chunked-upload request as a bearer token; body is
// the JSON that starts an upload or a part's raw bytes.
func (h *harness) uploads(token, method, path string, body []byte) reply {
	h.t.Helper()
	request, err := http.NewRequest(method, h.srv.URL+path, bytes.NewReader(body))
	if err != nil {
		h.t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+token)
	return h.do(request)
}

// A file sent in parts through the real routes: it cannot be attached
// or downloaded until its last part lands, then it is an attachment
// like any other, Range requests included.
func TestE2EChunkedUpload(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	_, general := site.space(casey, "The Stoop")
	riley := site.person("riley")
	content := []byte(strings.Repeat("a line of the big file\n", 200))

	status := site.rpc("", "stoop.instance.v1.InstanceService/GetInstanceStatus", map[string]any{}).expect(t, "ok")
	if got := status.str("uploadPartBytes"); got != "16777216" {
		t.Errorf("uploadPartBytes = %q, want 16 MiB", got)
	}

	site.uploads(riley, http.MethodPost, "/files/uploads",
		fmt.Appendf(nil, `{"channelId":%q,"name":"big.txt","size":%d}`, general, len(content))).
		expectStatus(t, http.StatusForbidden)
	created := site.uploads(casey, http.MethodPost, "/files/uploads",
		fmt.Appendf(nil, `{"channelId":%q,"name":"big.txt","size":%d}`, general, len(content))).
		expectStatus(t, http.StatusCreated)
	id := created.str("id")
	part := "/files/uploads/" + id

	first := site.uploads(casey, http.MethodPut, part+"?offset=0", content[:3000]).expectStatus(t, http.StatusOK)
	if first.body["received"] != float64(3000) {
		t.Errorf("first part: %s", first.raw)
	}
	// Unfinished: no message takes it, nobody downloads it, and it is
	// nobody else's to ask about.
	site.rpc(casey, "stoop.chat.v1.ChatService/SendMessage", map[string]any{
		"channelId": general, "attachmentIds": []string{id},
	}).expect(t, "invalid_argument", "unknown attachment")
	site.get(casey, "/files/"+id).expectStatus(t, http.StatusNotFound)
	site.uploads(riley, http.MethodGet, part, nil).expectStatus(t, http.StatusNotFound)
	site.uploads(riley, http.MethodPut, part+"?offset=3000", content[3000:]).expectStatus(t, http.StatusNotFound)
	site.uploads(riley, http.MethodDelete, part, nil).expectStatus(t, http.StatusNotFound)

	// A resend of the first part is told where the server is.
	again := site.uploads(casey, http.MethodPut, part+"?offset=0", content[:3000]).expectStatus(t, http.StatusConflict)
	if again.body["received"] != float64(3000) {
		t.Errorf("resent part: %s", again.raw)
	}
	last := site.uploads(casey, http.MethodPut, part+"?offset=3000", content[3000:]).expectStatus(t, http.StatusCreated)
	if last.str("id") != id || last.str("name") != "big.txt" || !strings.HasPrefix(last.str("contentType"), "text/plain") ||
		last.body["size"] != float64(len(content)) {
		t.Errorf("last part: %s", last.raw)
	}
	asked := site.uploads(casey, http.MethodGet, part, nil).expectStatus(t, http.StatusOK)
	if asked.str("file.id") != id {
		t.Errorf("status after finishing: %s", asked.raw)
	}

	site.rpc(casey, "stoop.chat.v1.ChatService/SendMessage", map[string]any{
		"channelId": general, "content": "the big one", "attachmentIds": []string{id},
	}).expect(t, "ok")
	attachments, _ := site.message(casey, general, "the big one")["attachments"].([]any)
	if len(attachments) != 1 {
		t.Fatalf("attachments on the message: %v", attachments)
	}
	if attached, _ := attachments[0].(map[string]any); attached["fileId"] != id || attached["name"] != "big.txt" {
		t.Errorf("attachment on the wire: %v", attachments[0])
	}

	request, err := http.NewRequest(http.MethodGet, site.srv.URL+"/files/"+id, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+casey)
	request.Header.Set("Range", "bytes=2990-3009")
	ranged := site.do(request).expectStatus(t, http.StatusPartialContent)
	if ranged.raw != string(content[2990:3010]) {
		t.Errorf("a range across the two parts = %q", ranged.raw)
	}
	if got := ranged.header.Get("Content-Range"); got != fmt.Sprintf("bytes 2990-3009/%d", len(content)) {
		t.Errorf("Content-Range = %q", got)
	}
	site.get(riley, "/files/"+id).expectStatus(t, http.StatusForbidden)

	// Cancelling an unfinished one removes it.
	abandoned := site.uploads(casey, http.MethodPost, "/files/uploads",
		fmt.Appendf(nil, `{"channelId":%q,"name":"never.txt","size":100}`, general)).expectStatus(t, http.StatusCreated).str("id")
	site.uploads(casey, http.MethodDelete, "/files/uploads/"+abandoned, nil).expectStatus(t, http.StatusNoContent)
	site.uploads(casey, http.MethodGet, "/files/uploads/"+abandoned, nil).expectStatus(t, http.StatusNotFound)
}

// The cap on one file through the real wiring: the files module's
// default until the operator sets a number, then that number, which may
// be above the default's old place as a ceiling and bounds a chunked
// upload at its start.
func TestE2EUploadCap(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	_, general := site.space(casey, "The Stoop")
	const megabyte = 1 << 20
	statusCap := func() string {
		return site.rpc("", "stoop.instance.v1.InstanceService/GetInstanceStatus", map[string]any{}).expect(t, "ok").str("maxUploadBytes")
	}
	declare := func(size int) reply {
		return site.uploads(casey, http.MethodPost, "/files/uploads",
			fmt.Appendf(nil, `{"channelId":%q,"name":"big.bin","size":%d}`, general, size))
	}

	if got := statusCap(); got != fmt.Sprint(500*megabyte) {
		t.Errorf("unset maxUploadBytes = %q, want 500 MB", got)
	}
	declare(500*megabyte+1).expectStatus(t, http.StatusRequestEntityTooLarge)

	site.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{
		"maxUploadBytes": fmt.Sprint(200 * megabyte),
	}).expect(t, "ok")
	if got := statusCap(); got != fmt.Sprint(200*megabyte) {
		t.Errorf("maxUploadBytes after setting 200 MB = %q", got)
	}
	created := declare(150*megabyte).expectStatus(t, http.StatusCreated)
	site.uploads(casey, http.MethodDelete, "/files/uploads/"+created.str("id"), nil).expectStatus(t, http.StatusNoContent)
	refused := declare(250*megabyte).expectStatus(t, http.StatusRequestEntityTooLarge)
	if got := refused.str("error"); got != "file must be 200 MB or smaller" {
		t.Errorf("over the operator's cap: %q", got)
	}

	site.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{
		"maxUploadBytes": fmt.Sprint(2048 * megabyte),
	}).expect(t, "ok")
	if got := statusCap(); got != fmt.Sprint(2048*megabyte) {
		t.Errorf("maxUploadBytes after setting 2 GB = %q", got)
	}
}

// Saving a storage limit alone leaves the cap on one file unset, so the
// default goes on applying, and the limit is what bounds an upload: here
// one smaller than the default cap.
func TestE2EStorageLimitAloneLeavesTheCapUnset(t *testing.T) {
	site := newHarness(t)
	casey := site.person("casey")
	_, general := site.space(casey, "The Stoop")
	declare := func(size int) reply {
		return site.uploads(casey, http.MethodPost, "/files/uploads",
			fmt.Appendf(nil, `{"channelId":%q,"name":"big.bin","size":%d}`, general, size))
	}

	saved := site.rpc(casey, "stoop.instance.v1.InstanceService/UpdateSettings", map[string]any{
		"storageQuotaBytes": "500000000",
	}).expect(t, "ok")
	if got := saved.str("status.maxUploadBytes"); got != fmt.Sprint(500<<20) {
		t.Errorf("maxUploadBytes after saving the limit alone = %q, want the default", got)
	}
	// Under the cap and over the limit: the limit refuses it.
	declare(500_000_001).expectStatus(t, http.StatusInsufficientStorage)
	created := declare(400_000_000).expectStatus(t, http.StatusCreated)
	site.uploads(casey, http.MethodDelete, "/files/uploads/"+created.str("id"), nil).expectStatus(t, http.StatusNoContent)
}
