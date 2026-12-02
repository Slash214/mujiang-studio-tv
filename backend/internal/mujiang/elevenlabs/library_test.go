package elevenlabs

import (
	"context"
	"net/http"
	"strings"
	"testing"
)

func TestElevenLabsPreviewDestinationAndRedirect(t *testing.T) {
	hits := 0
	lib := NewLibrary(fixtureConfig, transportFunc(func(r *http.Request) (*http.Response, error) {
		hits++
		if r.Header.Get("xi-api-key") != "" || r.URL.Host != "storage.googleapis.com" {
			t.Fatal("preview request escaped destination or carried credentials")
		}
		res := reply(302, "")
		res.Header.Set("Location", "https://unrelated.invalid/media")
		return res, nil
	}))
	for _, link := range []string{"http://storage.googleapis.com/eleven-public-prod/a.mp3", "https://storage.googleapis.com/other/a.mp3", "https://storage.googleapis.com/eleven-public-prod/%2e%2e/a", "https://127.0.0.1/audio", "https://storage.googleapis.com@unrelated.invalid/eleven-public-prod/a.mp3"} {
		if _, err := lib.DownloadPreview(context.Background(), Voice{PreviewURL: link}); err == nil {
			t.Fatal("accepted invalid preview URL")
		}
	}
	if hits != 0 {
		t.Fatal("requested untrusted link")
	}
	if _, err := lib.DownloadPreview(context.Background(), Voice{PreviewURL: "https://storage.googleapis.com/eleven-public-prod/a.mp3"}); err == nil || hits != 1 {
		t.Fatal("followed or accepted redirect")
	}
}

func TestElevenLabsDesignPreservesLongEnoughText(t *testing.T) {
	text := strings.Repeat("甲", 100)
	req := DesignRequest{Description: strings.Repeat("乙", 20), PreviewText: text, Confirmed: true}
	got, err := req.Text()
	if err != nil || got != text {
		t.Fatal("changed supplied audition")
	}
	req.PreviewText = ""
	got, err = req.Text()
	if err != nil || len([]rune(got)) < 100 || !strings.Contains(got, req.Description) {
		t.Fatal("missing neutral audition")
	}
}
