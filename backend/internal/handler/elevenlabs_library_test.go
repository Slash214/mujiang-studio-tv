package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	project "infinite-canvas/backend/internal/project"
)

type voiceTestTransport func(*http.Request) (*http.Response, error)

func (f voiceTestTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestElevenLabsLibraryWorkflow(t *testing.T) {
	const a = "AAAAAAAAAAAAAAAAAAAA"
	const b = "BBBBBBBBBBBBBBBBBBBB"
	const c = "CCCCCCCCCCCCCCCCCCCC"
	const noPreview = "DDDDDDDDDDDDDDDDDDDD"
	const desc = "一位说话从容自然、声音温和而清晰、语速平稳的年轻角色。"
	const preview = "https://storage.googleapis.com/eleven-public-prod/example/clip.mp3"
	const secret = "unit-test-only"
	configured := true
	calls, saves, downloads := 0, 0, 0
	failure := false
	wantModel := "eleven_ttv_v3"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/example/clip.mp3", "/eleven-public-prod/example/clip.mp3":
			downloads++
			if r.Header.Get("xi-api-key") != "" {
				t.Error("credential sent to preview")
			}
			w.Write([]byte("ID3-account"))
			return
		}
		if r.Header.Get("xi-api-key") != secret {
			t.Error("missing account credentials")
		}
		switch r.URL.Path {
		case "/v2/voices":
			q := r.URL.Query()
			if q.Get("voice_ids") == "" && (q.Get("search") != "中性" || q.Get("next_page_token") != "page 2") {
				t.Error("lost search or cursor")
			}
			voices := []gin.H{
				{"voice_id": a, "name": "测试音色", "category": "generated", "labels": gin.H{"age": "young"}, "description": desc, "preview_url": preview},
				{"voice_id": noPreview, "name": "无试听音色", "preview_url": "https://127.0.0.1/untrusted"},
			}
			if id := q.Get("voice_ids"); id != "" {
				matched := []gin.H{}
				for _, voice := range voices {
					if voice["voice_id"] == id {
						matched = append(matched, voice)
					}
				}
				voices = matched
			}
			json.NewEncoder(w).Encode(gin.H{"voices": voices, "has_more": true, "next_page_token": "next"})
		case "/v1/text-to-voice/design":
			calls++
			if failure {
				w.WriteHeader(401)
				json.NewEncoder(w).Encode(gin.H{"detail": gin.H{"status": "missing_permissions", "message": secret + " lacks voice_generation"}})
				return
			}
			var p map[string]string
			json.NewDecoder(r.Body).Decode(&p)
			if p["model_id"] != wantModel || !strings.Contains(p["text"], "早上好") || !strings.Contains(p["text"], desc) || utf8.RuneCountInString(p["text"]) < 100 {
				t.Error("design payload lost model, line or description")
			}
			w.Header().Set("character-cost", "123")
			json.NewEncoder(w).Encode(gin.H{"previews": []any{gin.H{"generated_voice_id": b, "duration_secs": 1.25, "audio_base_64": []byte("ID3-preview-b")}, gin.H{"generated_voice_id": c, "duration_secs": 2.0, "audio_base_64": []byte("ID3-preview-c")}}})
		case "/v1/text-to-voice":
			saves++
			var p map[string]string
			json.NewDecoder(r.Body).Decode(&p)
			if p["voice_name"] != "角色声音" || p["voice_description"] != desc {
				t.Error("save fields lost")
			}
			json.NewEncoder(w).Encode(gin.H{"voice_id": p["generated_voice_id"]})
		default:
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	target, _ := url.Parse(server.URL)
	lib := elevenlabs.NewLibrary(func() ([]byte, error) {
		if !configured {
			return []byte("{}"), nil
		}
		return []byte(`{"channels":[{"id":"mujiang-elevenlabs","enabled":true,"baseUrl":"https://api.elevenlabs.io","apiKey":"unit-test-only"}]}`), nil
	}, voiceTestTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.Scheme != "https" || (r.URL.Host != "api.elevenlabs.io" && r.URL.String() != preview) {
			t.Fatalf("unexpected destination")
		}
		clone := r.Clone(r.Context())
		clone.URL.Scheme = target.Scheme
		clone.URL.Host = target.Host
		return server.Client().Transport.RoundTrip(clone)
	}))
	env := newAssistantTestEnv(t, nil)
	svc := env.service
	db, err := svc.Database().DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	ps := svc.ProjectService()
	engine := gin.New()
	engine.Use(RuntimeDependenciesMiddleware(RuntimeDependencies{DesktopTrust: func(*http.Request) bool { return true }}))
	registerElevenLabsVoiceRoutes(engine.Group("/api"), svc, ps, nil, lib, func(user string, data []byte, duration int64) (string, error) {
		res, err := svc.ResourceService().StoreGenerated(user, "audio", "preview.mp3", "audio/mpeg", int64(len(data)), 0, 0, duration, bytes.NewReader(data))
		if err != nil {
			return "", err
		}
		return res.ID, nil
	})
	call := func(path string, body any, status int, out any) {
		t.Helper()
		method := "GET"
		if body != nil {
			method = "POST"
		}
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "http://127.0.0.1/api/voice-profiles/elevenlabs"+path, bytes.NewReader(raw))
		req.RemoteAddr = "127.0.0.1:12345"
		req.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		if strings.Contains(w.Body.String(), secret) {
			t.Fatal("credential in client response")
		}
		if w.Code != status {
			t.Fatalf("%s got %d: %s", path, w.Code, w.Body.String())
		}
		if out != nil {
			var env struct{ Data json.RawMessage }
			if json.Unmarshal(w.Body.Bytes(), &env) != nil || json.Unmarshal(env.Data, out) != nil {
				t.Fatal("invalid response envelope")
			}
		}
	}
	var page elevenlabs.Page
	const list = "/account-voices?search=%E4%B8%AD%E6%80%A7&pageToken=page+2"
	configured = false
	call(list, nil, 412, nil)
	configured = true
	call(list, nil, 200, &page)
	if len(page.Voices) != 2 || page.Next != "next" || page.Voices[0].PreviewURL != preview || page.Voices[0].Labels["age"] != "young" {
		t.Fatal("incomplete list")
	}
	if page.Voices[1].ID != noPreview || page.Voices[1].Name != "无试听音色" || page.Voices[1].PreviewURL != "" {
		t.Fatal("account voice with unsafe preview must remain selectable without a preview")
	}
	var imported struct{ Profile project.VoiceProfileSummary }
	call("", gin.H{"name": "无试听音色", "voiceId": noPreview, "previewUrl": preview}, 200, &imported)
	if imported.Profile.VoiceKey != noPreview || imported.Profile.SampleResourceID != "" || downloads != 0 {
		t.Fatal("account import must retain membership and ignore both untrusted and client-supplied previews")
	}
	var result struct {
		Profile   project.VoiceProfileSummary
		Character *project.CharacterDetail
	}
	call("", gin.H{"name": "已有音色", "voiceId": a, "previewUrl": "https://example.invalid/injected"}, 200, &result)
	if result.Profile.SampleResourceID == "" || downloads != 1 {
		t.Fatal("missing account preview")
	}
	call("", gin.H{"name": "已有音色", "voiceId": a}, 200, &result)
	if downloads != 1 {
		t.Fatal("re-downloaded existing sample")
	}
	call("/design", gin.H{"description": desc, "modelId": "eleven_v4", "confirmed": true}, 400, nil)
	call("/design", gin.H{"description": desc}, 400, nil)
	call("/design", gin.H{"description": strings.Repeat("字", 1001), "confirmed": true}, 400, nil)
	if calls != 0 {
		t.Fatal("billed invalid design")
	}
	input := gin.H{"description": desc, "previewText": "早上好", "confirmed": true}
	failure = true
	call("/design", input, 403, nil)
	failure = false
	var previews []elevenlabs.Preview
	call("/design", input, 200, &previews)
	if calls != 2 || len(previews) != 2 || previews[0].DurationMs != 1250 || previews[0].ResourceID == previews[1].ResourceID {
		t.Fatal("invalid preview resources or request count")
	}
	var logs []model.ApiCallLog
	if err := svc.Database().Where("operation = ?", "voice_design").Find(&logs).Error; err != nil || len(logs) != 2 {
		t.Fatal("missing usage records", err)
	}
	okUsage := false
	for _, l := range logs {
		if l.Status == model.ApiCallStatusFailed && (l.StatusCode != 401 || l.ErrorCode != "missing_permissions" || !strings.Contains(l.Error, "voice_generation") || strings.Contains(l.Error, secret)) {
			t.Fatalf("missing safe rejection diagnostics")
		}
		if strings.Contains(l.ResponseBody, secret) {
			t.Fatal("credential logged")
		}
		if l.Status == model.ApiCallStatusSucceeded && l.MediaCount == 2 && strings.Contains(l.ResponseBody, `"characterCost":123`) {
			okUsage = true
		}
	}
	if !okUsage {
		t.Fatal("upstream usage not recorded")
	}
	save := gin.H{"name": "角色声音", "description": desc, "generatedVoiceId": b, "sampleResourceId": previews[1].ResourceID, "characterAssetId": "ignored-without-project"}
	call("/design/save", save, 400, nil)
	save["language"] = "en-US"
	save["sampleResourceId"] = previews[0].ResourceID
	call("/design/save", save, 200, &result)
	call("/design/save", save, 200, &result)
	if result.Profile.Language != "en-US" || result.Character != nil || saves != 1 || result.Profile.SampleResourceID != previews[0].ResourceID || result.Profile.VoiceKey != b {
		t.Fatal("saved wrong sample or duplicated remote voice")
	}
	owner, err := svc.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	p, err := ps.CreateProject(owner.ID, project.CreateProjectRequest{Name: "声音测试"})
	if err != nil {
		t.Fatal(err)
	}
	char, err := ps.CreateProjectCharacter(owner.ID, p.ID, project.CreateProjectCharacterRequest{Name: "角色"})
	if err != nil {
		t.Fatal(err)
	}
	save["projectId"] = p.ID
	save["characterAssetId"] = char.Asset.ID
	save["generatedVoiceId"] = c
	save["sampleResourceId"] = previews[1].ResourceID
	call("/design/save", save, 200, &result)
	detail, err := ps.ProjectCharacter(owner.ID, p.ID, char.Asset.ID)
	if err != nil || result.Character == nil || detail.Character.Voice == nil || detail.Character.Voice.Profile.ID != result.Profile.ID || result.Profile.SampleResourceID != previews[1].ResourceID || saves != 2 {
		t.Fatal("binding missing or wrong sample", err)
	}
	wantModel = "eleven_multilingual_ttv_v2"
	input["modelId"] = wantModel
	call("/design", input, 200, nil)
}
