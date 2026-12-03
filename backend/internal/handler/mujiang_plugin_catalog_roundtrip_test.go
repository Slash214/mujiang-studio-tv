package handler

import (
	"bytes"
	"encoding/json"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/plugins"
	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/workspace"
)

// This uses the same encrypted local store, shipped plugin loader and public
// operation as desktop. Its only credentials are invented, local test markers.
func TestShippedAudioChannelRepairCatalogAndCredentialRoundTrip(t *testing.T) {
	const pluginID = "mujiang-elevenlabs"
	wantModels := map[string]bool{"eleven_v4": true, "eleven_v4_turbo": true, "eleven_flash_v2_5": true, "eleven_v3": true, "eleven_multilingual_v2": true}
	const oldMarker, newMarker = "test-only-before", "test-only-after"
	dir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	sqlDB.SetMaxOpenConns(1)
	svc := app.NewLocal(repository.New(db), dir)
	body := []byte(`{"channels":[{"id":"mujiang-elevenlabs","enabled":true,"interfaceType":"openai-image","baseUrl":"https://wrong.invalid","scope":"user","authType":"header","apiKey":"test-only-before","models":["eleven_multilingual_v2"],"modelProfiles":[{"model":"eleven_multilingual_v2","protocol":"openai-image","capability":"image"}]}]}`)
	if err := svc.SaveLocalModelConfig(body); err != nil {
		t.Fatal(err)
	}
	registry := operations.NewRegistry(svc, operations.NewStore(db))
	operations.RegisterDefaultOps(registry)
	matches := func(capability string) []modelcatalog.PublicChannelModel {
		t.Helper()
		params, _ := json.Marshal(map[string]string{"capability": capability})
		result, err := registry.Execute(operations.Request{Op: "model.catalog", UserID: "desktop-owner", Caller: operations.ManualCaller(true), Params: params})
		if err != nil {
			t.Fatal(err)
		}
		wire, err := json.Marshal(result.Result)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(wire, []byte(oldMarker)) || bytes.Contains(wire, []byte(newMarker)) {
			t.Fatal("public catalog exposed a test credential")
		}
		var catalog modelcatalog.CatalogResponse
		if err := json.Unmarshal(wire, &catalog); err != nil {
			t.Fatal(err)
		}
		var found []modelcatalog.PublicChannelModel
		for _, c := range catalog.Channels {
			if c.ID == pluginID {
				found = append(found, c.Models...)
			}
		}
		return found
	}
	// Simulate a desktop restart after a user saved the stale image profile.
	rt, err := plugins.NewRuntime(dir)
	if err != nil {
		t.Fatal(err)
	}
	audio := matches("audio")
	if len(audio) != len(wantModels) || len(matches("image")) != 0 {
		t.Fatal("unexpected public TTS catalog")
	}
	for _, m := range audio {
		if !wantModels[m.ModelKey] || m.Capability != "audio" || m.Protocol != pluginID {
			t.Fatalf("unexpected public model %q", m.ModelKey)
		}
		delete(wantModels, m.ModelKey)
	}
	ad, ok := rt.Registry().Get(pluginID)
	if !ok {
		t.Fatal("repaired plugin protocol absent from runtime")
	}
	module, ok := ad.(protocol.ModuleProvider)
	if !ok || module.Auth.Type != "header" || module.Auth.Header != "xi-api-key" || module.Auth.Field != "apiKey" {
		t.Fatal("catalog protocol does not resolve to the shipped xi-api-key adapter")
	}
	store, err := workspace.NewProviderConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	readTestCredential := func() string {
		t.Helper()
		doc, err := svc.ReadLocalModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		var cfg struct{ Channels []struct{ ID, APIKey string } }
		if err := json.Unmarshal(doc, &cfg); err != nil {
			t.Fatal(err)
		}
		for _, c := range cfg.Channels {
			if c.ID == pluginID {
				return c.APIKey
			}
		}
		t.Fatal("test channel missing")
		return ""
	}
	saveRedacted := func(replacement string) {
		t.Helper()
		cfg, rev, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		original, err := json.Marshal(cfg)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(original, []byte(oldMarker)) || bytes.Contains(original, []byte(newMarker)) {
			t.Fatal("redacted form exposed a stored marker")
		}
		for _, item := range cfg["channels"].([]any) {
			channel := item.(map[string]any)
			if channel["id"] == pluginID && replacement != "" {
				channel["apiKey"] = replacement
			}
		}
		form, err := json.Marshal(cfg)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := store.SaveLocalModelConfigRevision(form, rev); err != nil {
			t.Fatal(err)
		}
	}
	if readTestCredential() != oldMarker {
		t.Fatal("repair replaced the synthetic credential")
	}
	saveRedacted("")
	if readTestCredential() != oldMarker {
		t.Fatal("saving redacted form lost the existing credential")
	}
	saveRedacted(newMarker)
	if _, err = plugins.NewRuntime(dir); err != nil {
		t.Fatal(err)
	}
	if readTestCredential() != newMarker || len(matches("audio")) != len(audio) {
		t.Fatal("explicit credential replacement or repaired catalog did not survive restart")
	}
}
