package plugins

import (
	"encoding/json"
	"errors"
	"os"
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
		err := provisionElevenLabsChannel(s)
		if s.reads != 2 || s.writes != 2 || (conflicts == 1 && err != nil) || (conflicts == 2 && !errors.Is(err, workspace.ErrProviderConfigRevisionConflict)) {
			t.Fatalf("conflicts=%d reads=%d writes=%d err=%v", conflicts, s.reads, s.writes, err)
		}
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
