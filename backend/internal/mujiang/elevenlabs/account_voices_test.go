package elevenlabs

import (
	"context"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/kernel"
)

const voiceA = "01234567890123456789"
const voiceB = "abcdefghijABCDEFGHIJ"
const otherVoice = "bbbbbbbbbbbbbbbbbbbb"

type transportFunc func(*http.Request) (*http.Response, error)

func (fn transportFunc) RoundTrip(req *http.Request) (*http.Response, error) { return fn(req) }
func fixtureConfig() ([]byte, error) {
	return []byte(`{"channels":[{"id":"another","apiKey":"different-fixture"},{"id":"mujiang-elevenlabs","enabled":true,"baseUrl":"https://api.elevenlabs.io/","apiKey":"fixture-only"}]}`), nil
}
func reply(status int, body string) *http.Response {
	return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}
}

func TestAccountVoicesPaginationFiltersAndPreservesRequestOrder(t *testing.T) {
	pages := 0
	client := &http.Client{Transport: transportFunc(func(req *http.Request) (*http.Response, error) {
		pages++
		if req.Method != "GET" || req.URL.Scheme != "https" || req.URL.Host != "api.elevenlabs.io" || req.URL.Path != "/v2/voices" || req.Header.Get("xi-api-key") != "fixture-only" {
			t.Fatal("wrong lookup destination, method or authentication")
		}
		if !reflect.DeepEqual(req.URL.Query()["voice_ids"], []string{voiceA, voiceB}) {
			t.Fatal("request not restricted to selected voice IDs")
		}
		if pages == 1 {
			return reply(200, `{"voices":[{"voice_id":"`+otherVoice+`"},{"voice_id":"`+voiceB+`","name":"private metadata"}],"has_more":true,"next_page_token":"opaque +& token"}`), nil
		}
		if req.URL.Query().Get("next_page_token") != "opaque +& token" {
			t.Fatal("incorrect continuation")
		}
		return reply(200, `{"voices":[{"voice_id":"`+voiceA+`"}],"has_more":false}`), nil
	})}
	found, err := verifyAccountVoices(context.Background(), []string{voiceA, voiceB, voiceA}, fixtureConfig, client)
	if err != nil || pages != 2 || !reflect.DeepEqual(found, []string{voiceA, voiceB}) {
		t.Fatalf("pages=%d found=%v err=%v", pages, found, err)
	}
}

func TestAccountVoiceLookupRejectsRedirectAndDoesNotLeakErrors(t *testing.T) {
	cases := []struct {
		status int
		body   string
		want   int
	}{
		{302, "body containing fixture-only", 502}, {401, "fixture-only", 412}, {403, "fixture-only", 412},
		{429, "fixture-only", 429}, {500, "fixture-only", 502}, {200, `{"voices":[]}`, 502},
		{200, `{"voices":[],"has_more":true}`, 502},
	}
	for _, tc := range cases {
		hits := 0
		client := &http.Client{Transport: transportFunc(func(req *http.Request) (*http.Response, error) {
			hits++
			if req.URL.Host != "api.elevenlabs.io" || hits > 1 {
				t.Fatal("redirect sent a second request")
			}
			res := reply(tc.status, tc.body)
			res.Header.Set("Location", "https://different.invalid/")
			return res, nil
		})}
		_, err := verifyAccountVoices(context.Background(), []string{voiceA}, fixtureConfig, client)
		var public *kernel.AppError
		if !errors.As(err, &public) || public.Status != tc.want || strings.Contains(err.Error(), "fixture-only") {
			t.Fatalf("status=%d error=%v", tc.status, err)
		}
	}
}

func TestAccountVoiceLookupFailsClosedOnCyclicCursor(t *testing.T) {
	pages := 0
	client := &http.Client{Transport: transportFunc(func(*http.Request) (*http.Response, error) {
		pages++
		return reply(200, `{"has_more":true,"next_page_token":"same","voices":[]}`), nil
	})}
	if _, err := verifyAccountVoices(context.Background(), []string{voiceA}, fixtureConfig, client); err == nil || pages != 2 {
		t.Fatal("repeating cursor accepted")
	}
}

func TestAccountVoiceLookupValidatesBeforeReadOrNetwork(t *testing.T) {
	for _, ids := range [][]string{nil, {"invalid"}, make([]string, 15)} {
		_, err := VerifyAccountVoices(context.Background(), ids, func() ([]byte, error) { t.Fatal("invalid request read config"); return nil, nil })
		var public *kernel.AppError
		if !errors.As(err, &public) || public.Status != 400 {
			t.Fatalf("validation err=%v", err)
		}
	}
	for _, config := range []string{`{"channels":[]}`, `{"channels":[{"id":"mujiang-elevenlabs","enabled":false,"baseUrl":"https://api.elevenlabs.io","apiKey":"fixture-only"}]}`, `{"channels":[{"id":"mujiang-elevenlabs","enabled":true,"baseUrl":"https://relay.invalid","apiKey":"fixture-only"}]}`} {
		_, err := verifyAccountVoices(context.Background(), []string{voiceA}, func() ([]byte, error) { return []byte(config), nil }, &http.Client{Transport: transportFunc(func(*http.Request) (*http.Response, error) { t.Fatal("unexpected request"); return nil, nil })})
		var public *kernel.AppError
		if !errors.As(err, &public) || public.Status != 412 {
			t.Fatalf("config error %v", err)
		}
	}
}
