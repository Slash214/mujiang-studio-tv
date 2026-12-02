package handler

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

// A stale settings client carries old model/profile values, even when the user
// only changes its enabled flag or enters a replacement credential.
func TestWorkspaceSettingsPutPreservesAudioContractThroughStaleEdits(t *testing.T) {
	router, store := newModelConfigTestRouter(t)
	const id = "mujiang-elevenlabs"
	const saved, replacement = "fixture-before", "fixture-after"
	fixture := []byte(`{"channels":[{"id":"mujiang-elevenlabs","ownerPluginId":"mujiang-elevenlabs","scope":"user","baseUrl":"https://api.elevenlabs.io","interfaceType":"mujiang-elevenlabs","enabled":true,"apiKey":"fixture-before","models":["eleven_multilingual_v2"],"modelProfiles":[{"model":"eleven_multilingual_v2","capability":"audio","protocol":"mujiang-elevenlabs","authType":"header"}]}]}`)
	if err := store.SaveLocalModelConfig(fixture); err != nil {
		t.Fatal(err)
	}
	const endpoint = "/api/workspace/model-config"
	for idx, enabled := range []bool{false, true} {
		get := httptest.NewRecorder()
		router.ServeHTTP(get, WithExternalBusinessPrincipal(httptest.NewRequest(http.MethodGet, endpoint, nil), false))
		if get.Code != 200 || bytes.Contains(get.Body.Bytes(), []byte(saved)) || bytes.Contains(get.Body.Bytes(), []byte(replacement)) {
			t.Fatal("settings GET failed or exposed the synthetic credential")
		}
		data := modelConfigResponseData(t, get)
		cfg := data["config"].(map[string]any)
		found := false
		for _, v := range cfg["channels"].([]any) {
			c := v.(map[string]any)
			if c["id"] != id {
				continue
			}
			found = true
			c["enabled"] = enabled
			c["interfaceType"] = "openai-image"
			c["modelProfiles"] = []any{map[string]any{"model": "eleven_multilingual_v2", "capability": "image", "protocol": "openai-image", "authType": "bearer"}}
			if idx == 1 {
				c["apiKey"] = replacement
			}
		}
		if !found {
			t.Fatal("audio channel absent before stale-client submission")
		}
		body, _ := json.Marshal(map[string]any{"expectedRevision": data["revision"], "config": cfg})
		put := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPut, endpoint, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		router.ServeHTTP(put, WithExternalBusinessPrincipal(req, false))
		if put.Code != 200 {
			t.Fatalf("settings PUT status %d", put.Code)
		}
		original, err := store.ReadLocalModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		var cfgAfter struct {
			Channels []struct {
				ID, InterfaceType, APIKey string
				Enabled                   bool
				ModelProfiles             []struct{ Capability, Protocol, AuthType string }
			}
		}
		if err := json.Unmarshal(original, &cfgAfter); err != nil {
			t.Fatal(err)
		}
		verified := false
		for _, c := range cfgAfter.Channels {
			if c.ID != id {
				continue
			}
			verified = true
			if c.Enabled != enabled || c.InterfaceType != id || len(c.ModelProfiles) != 1 || c.ModelProfiles[0].Capability != "audio" || c.ModelProfiles[0].Protocol != id || c.ModelProfiles[0].AuthType != "header" {
				t.Fatal("stale settings form changed the managed audio contract or lost the user's enablement")
			}
			want := saved
			if idx == 1 {
				want = replacement
			}
			if c.APIKey != want {
				t.Fatal("settings PUT did not preserve or explicitly replace the synthetic credential")
			}
		}
		if !verified {
			t.Fatal("channel lost after settings write")
		}
	}
}
