package generation

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestImageGatewayConcurrencyRetriesOnlyExplicitRejection(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	for _, code := range []string{"gateway_concurrency_limit", "quota_exceeded"} {
		calls := 0
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			raw, _ := io.ReadAll(r.Body)
			if string(raw) != "multipart-fixture" {
				t.Error("changed upload")
			}
			if calls == 1 {
				w.WriteHeader(429)
				fmt.Fprintf(w, `{"error":{"code":"%s"}}`, code)
				return
			}
			w.Write([]byte("ok"))
		}))
		req, _ := http.NewRequest("POST", server.URL+"/v1/images/edits", bytes.NewBufferString("multipart-fixture"))
		_, _, err := DoBinary(req)
		server.Close()
		if code == "gateway_concurrency_limit" && (err != nil || calls != 2) || code == "quota_exceeded" && (err == nil || calls != 1) {
			t.Fatal(code, calls, err)
		}
	}
}
