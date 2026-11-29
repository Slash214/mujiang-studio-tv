package plugins

import (
	"encoding/json"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/workspace"
)

func TestElevenLabsStartupPreservesUserSetting(t *testing.T) {
	root, err := filepath.Abs("../../../plugin-packages")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", root)
	dir := t.TempDir()
	rt, err := NewRuntime(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := rt.Registry().Resolve(elevenLabsID); !ok {
		t.Fatal("missing ElevenLabs module")
	}
	store, err := workspace.NewProviderConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	config, revision, err := store.ReadRedactedStoredModelConfig()
	if err != nil {
		t.Fatal(err)
	}
	channels := config["channels"].([]any)
	if len(channels) != 1 || channels[0].(map[string]any)["interfaceType"] != elevenLabsID {
		t.Fatal("expected one local audio channel")
	}
	if channels[0].(map[string]any)["enabled"] != false {
		t.Fatal("new channel must wait for user setup")
	}
	channels[0].(map[string]any)["enabled"] = true
	body, err := json.Marshal(config)
	if err != nil {
		t.Fatal(err)
	}
	revision, err = store.SaveLocalModelConfigRevision(body, revision)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = NewRuntime(dir); err != nil {
		t.Fatal(err)
	}
	config, after, err := store.ReadRedactedStoredModelConfig()
	if err != nil || after != revision || config["channels"].([]any)[0].(map[string]any)["enabled"] != true {
		t.Fatal("restart changed an existing channel")
	}
}
