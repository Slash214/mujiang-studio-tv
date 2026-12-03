package generation

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestImageGatewayConcurrencyRetriesOnlyExplicitRejection(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	for _, tc := range []struct {
		body  string
		retry bool
	}{
		{`{"error":{"code":"gateway_concurrency_limit"},"request_id":"trace-429"}`, true},
		{`{"error":{"code":"throttled"}}`, true},
		{`{"error":{"code":"rate_limit_exceeded"}}`, true},
		{`{"error":{"code":"gateway_concurrency_limit"},"case":"job-header"}`, false},
		{`{"error":{"code":"quota_exceeded"}}`, false},
		{`{"error":{"code":"gateway_concurrency_limit","task_id":"existing"}}`, false},
		{`{"error":{"code":"gateway_concurrency_limit"},"data":{"job_id":"existing"}}`, false},
		{`{"error":{"code":"gateway_concurrency_limit"},"accepted":true}`, false},
		{`{"error":{"code":"gateway_concurrency_limit"},"charged":true}`, false},
		{`{}`, false},
	} {
		t.Run(tc.body, func(t *testing.T) {
			calls := 0
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				raw, _ := io.ReadAll(r.Body)
				if string(raw) != "fixture" {
					t.Error("changed upload")
				}
				if calls == 1 {
					if strings.Contains(tc.body, "job-header") {
						w.Header().Set("X-Image-Job-Id", "existing-job")
					}
					w.Header().Set("Retry-After", "90")
					w.Header().Set("X-Request-ID", "trace-429")
					w.WriteHeader(429)
					io.WriteString(w, tc.body)
					return
				}
				io.WriteString(w, "ok")
			}))
			defer server.Close()
			send := func() ([]byte, error) {
				req, _ := http.NewRequest("POST", server.URL+"/v1/images/edits", bytes.NewBufferString("fixture"))
				data, _, err := DoBinary(req)
				return data, err
			}
			_, err := send()
			now := time.Now()
			next, ok := GatewayRetryTime(err, 1, now, now.Add(time.Hour))
			var marked ImageGatewayLimit
			if calls != 1 || !errors.As(err, &marked) || ok != tc.retry {
				t.Fatalf("calls=%d retry=%t err=%v", calls, ok, err)
			}
			if ok {
				if marked.Cause.RequestID != "trace-429" {
					t.Fatal(marked.Cause.RequestID)
				}
				if wake, _ := GatewayRetryTime(err, 1, now, now.Add(time.Second)); !wake.Equal(now.Add(time.Second)) {
					t.Fatal(wake)
				}
				if next.Sub(now) != 90*time.Second {
					t.Fatal(next.Sub(now))
				}
				if data, err := send(); err != nil || string(data) != "ok" || calls != 2 {
					t.Fatal(calls, err)
				}
			}
		})
	}
}
