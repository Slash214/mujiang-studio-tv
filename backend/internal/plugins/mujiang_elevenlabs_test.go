package plugins

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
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
	models := channels[0].(map[string]any)["models"].([]any)
	if !reflect.DeepEqual(models, []any{"eleven_v4", "eleven_v4_turbo", "eleven_flash_v2_5", "eleven_v3", "eleven_multilingual_v2"}) {
		t.Fatalf("unexpected TTS catalog order: %v", models)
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

type conflictingElevenLabsStore struct {
	reads, writes, conflicts int
}

func (s *conflictingElevenLabsStore) ReadRedactedStoredModelConfig() (map[string]any, int64, error) {
	s.reads++
	return map[string]any{"revisionMarker": s.reads}, int64(s.reads), nil
}

func (s *conflictingElevenLabsStore) SaveLocalModelConfigRevision(body []byte, rev int64) (int64, error) {
	s.writes++
	var config map[string]any
	if err := json.Unmarshal(body, &config); err != nil {
		return 0, err
	}
	if config["revisionMarker"] != float64(s.reads) || rev != int64(s.reads) {
		return 0, errors.New("stale snapshot")
	}
	if s.writes <= s.conflicts {
		return rev, workspace.ErrProviderConfigRevisionConflict
	}
	return rev + 1, nil
}

func TestElevenLabsBoundedCAS(t *testing.T) {
	for _, conflicts := range []int{1, 2} {
		s := &conflictingElevenLabsStore{conflicts: conflicts}
		def, err := readAudioChannelDefinition("../../../plugins/mujiang-elevenlabs")
		if err != nil {
			t.Fatal(err)
		}
		err = provisionElevenLabsChannel(s, def, true)
		if s.reads != 2 || s.writes != 2 || (conflicts == 1 && err != nil) || (conflicts == 2 && !errors.Is(err, workspace.ErrProviderConfigRevisionConflict)) {
			t.Fatalf("conflicts=%d reads=%d writes=%d err=%v", conflicts, s.reads, s.writes, err)
		}
	}
}

func TestElevenLabsCatalogUpgradeDefaultOnlyOnce(t *testing.T) {
	def, err := readAudioChannelDefinition("../../../plugins/mujiang-elevenlabs")
	if err != nil {
		t.Fatal(err)
	}
	v2 := elevenLabsID + "::eleven_multilingual_v2"
	config := map[string]any{"audioModel": v2, "channels": []any{map[string]any{"id": elevenLabsID, "models": []any{"eleven_multilingual_v2"}}}}
	if _, err := addElevenLabsChannel(config, def, true); err != nil || config["audioModel"] != elevenLabsID+"::eleven_v4" {
		t.Fatal("default did not upgrade", err)
	}
	config["audioModel"] = v2
	if changed, err := addElevenLabsChannel(config, def, true); err != nil || changed || config["audioModel"] != v2 {
		t.Fatal("explicit v2 selection lost", err)
	}
}

func TestElevenLabsRecoveredConfigDoesNotBlockStartup(t *testing.T) {
	root, err := filepath.Abs("../../../plugin-packages")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", root)
	dir := t.TempDir()
	store, err := workspace.NewProviderConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.SaveLocalModelConfig([]byte(`{"channels":[]}`)); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, workspace.LocalProviderConfigFile)
	if err := os.Rename(path, path+".bak"); err != nil {
		t.Fatal(err)
	}
	rt, err := NewRuntime(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := rt.Registry().Resolve(elevenLabsID); !ok {
		t.Fatal("missing plugin after backup recovery")
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("recovered configuration was overwritten")
	}
}

func TestElevenLabsRepairsCorruptSavedProfileWithoutReplacingCredentialsOrDisabledState(t *testing.T) {
	root, err := filepath.Abs("../../../plugin-packages")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", root)
	for _, enabled := range []bool{false, true} {
		dir := t.TempDir()
		store, err := workspace.NewProviderConfig(dir)
		if err != nil {
			t.Fatal(err)
		}
		other := map[string]any{"id": "unrelated", "name": "keep"}
		broken := map[string]any{"id": elevenLabsID, "enabled": enabled, "apiKey": "synthetic-only", "modelProfiles": []any{map[string]any{"model": "eleven_multilingual_v2", "capability": "image", "authType": "bearer", "protocol": "openai-image", "capabilityConfig": map[string]any{"image": map[string]any{"maxImages": 16}}}}}
		body, err := json.Marshal(map[string]any{"channels": []any{other, broken}})
		if err != nil {
			t.Fatal(err)
		}
		if err = store.SaveLocalModelConfig(body); err != nil {
			t.Fatal(err)
		}
		if _, err = NewRuntime(dir); err != nil {
			t.Fatal(err)
		}
		cfg, rev, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		channels := cfg["channels"].([]any)
		c := channels[1].(map[string]any)
		profile := c["modelProfiles"].([]any)[0].(map[string]any)
		if len(channels) != 2 || channels[0].(map[string]any)["name"] != "keep" || c["enabled"] != enabled || profile["capability"] != "audio" || profile["authType"] != "header" || profile["protocol"] != elevenLabsID || profile["capabilityConfig"] != nil {
			t.Fatal("catalog repair did not preserve expected fields")
		}
		plain, err := store.ReadLocalModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Contains(plain, []byte("synthetic-only")) {
			t.Fatal("lost fixture credential")
		}
		if _, err = NewRuntime(dir); err != nil {
			t.Fatal(err)
		}
		_, after, err := store.ReadRedactedStoredModelConfig()
		if err != nil || after != rev {
			t.Fatal("healthy config was written again")
		}
	}
}
