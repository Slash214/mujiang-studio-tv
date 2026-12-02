package plugins

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/pluginhost"
	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/workspace"
)

func TestMujiangLocalModuleReadsOnlyWorkspaceWorkflow(t *testing.T) {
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
	adapter, ok := rt.Registry().Resolve("mujiang-comfyui")
	if !ok {
		t.Fatal("local module was not registered")
	}
	module := adapter.(protocol.ModuleProvider)
	if module.Auth.Type != "none" || module.WorkspaceOptions == nil || !slices.Contains(module.Info.Scopes, "agent") {
		t.Fatal("local module was not bound")
	}
	store, err := workspace.NewProviderConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	const modelID = "IV2-图生视频"
	err = store.SaveLocalModelConfig([]byte(`{"comfyUI":{"workflows":[{"workflowId":"IV2-图生视频","capability":"image"},{"workflowId":"IV2-图生视频","usageSlot":"video_i2v","capability":"video","workflowJson":{"7":{"class_type":"SaveVideo"}}},{"workflowId":"Qwen","capability":"image"}]}}`))
	if err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"models", "submit"} {
		got, err := module.WorkspaceOptions(method, modelID)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(got)
		if err != nil {
			t.Fatal(err)
		}
		var rows []map[string]any
		if err := json.Unmarshal(raw, &rows); err != nil {
			t.Fatal(err)
		}
		if method == "models" && (len(rows) != 1 || rows[0]["workflowJson"] != nil) {
			t.Fatalf("catalog: %s", raw)
		}
		if method == "submit" && (len(rows) != 1 || rows[0]["workflowJson"] == nil) {
			t.Fatalf("submission: %s", raw)
		}
	}
	if _, err := module.WorkspaceOptions("submit", "removed"); err == nil {
		t.Fatal("missing workflow must fail before any submission")
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Skip("Node is unavailable")
	}
	t.Cleanup(pluginhost.UseCommandForTesting(node, filepath.Join(filepath.Dir(root), "agent-host", "plugin-host.mjs")))
	listed, err := generation.ListModuleProviderModels(context.Background(), module, "http://comfy.test", "")
	if err != nil || len(listed) != 1 || listed[0].ID != modelID {
		t.Fatalf("module host catalog = %#v, %v", listed, err)
	}
	if _, _, err := rt.ResolvePackageFile("mujiang-comfyui", "/presets.json"); err != nil {
		t.Fatalf("settings page preset resource: %v", err)
	}
}

func TestMujiangStartupUpgradesOnlyMissingCapabilities(t *testing.T) {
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
	const old = `{"channels":[{"id":"mujiang-comfyui","interfaceType":"mujiang-comfyui","modelProfiles":[{"model":"T2V-文生视频","protocol":"mujiang-comfyui","capability":"video","displayName":"my title"},{"model":"IV2-图生视频","protocol":"mujiang-comfyui","capability":"video","capabilityConfig":{"custom":true}}]},{"id":"mujiang-elevenlabs","enabled":false}]}`
	if _, err = store.SaveLocalModelConfigRevision([]byte(old), 0); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := NewRuntime(dir); err != nil {
			t.Fatal(err)
		}
		config, revision, err := store.ReadRedactedStoredModelConfig()
		// The two shipped channels each repair once after the fixture write.
		if err != nil || revision != 3 {
			t.Fatalf("revision=%d err=%v", revision, err)
		}
		profiles := config["channels"].([]any)[0].(map[string]any)["modelProfiles"].([]any)
		original := profiles[1].(map[string]any)["capabilityConfig"].(map[string]any)
		if original["video"] == nil || original["custom"] != true {
			t.Fatal("existing capability overwritten")
		}
		upgraded := profiles[0].(map[string]any)
		duration := upgraded["capabilityConfig"].(map[string]any)["video"].(map[string]any)["duration"].(map[string]any)
		if upgraded["displayName"] != "my title" || duration["continuous"] != true || duration["max"] != 16.0 || duration["fractionalMin"] != 124.0/24 {
			t.Fatal("missing duration capability")
		}
	}
}

func TestMujiangLegacyDurationMigration(t *testing.T) {
	for _, tc := range []struct {
		name, duration string
		migrate        bool
	}{
		{"previous builtin range", `{"selection":"range","min":1,"max":15,"step":1,"default":6}`, true},
		{"custom default", `{"selection":"range","min":1,"max":15,"step":1,"default":7}`, false},
		{"custom fractional max", `{"selection":"range","continuous":true,"min":5.166666666666667,"max":20,"step":0.041666666666666664,"default":8}`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var old map[string]any
			if err := json.Unmarshal([]byte(tc.duration), &old); err != nil {
				t.Fatal(err)
			}
			video := map[string]any{"duration": old, "defaultResolution": "custom"}
			current := map[string]any{"continuous": true}
			changed := upgradeMujiangDuration(map[string]any{"video": video}, current)
			want := old
			if tc.migrate {
				want = current
			}
			if changed != tc.migrate || !reflect.DeepEqual(video["duration"], want) || video["defaultResolution"] != "custom" {
				t.Fatalf("changed=%t, video=%v", changed, video)
			}
		})
	}
}

func TestMujiangStartupAudioCapabilities(t *testing.T) {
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
	cfg := `{"comfyUI":{"enabled":true,"baseUrl":"http://fixture.invalid","workflows":[
        {"workflowId":"T2V-文生视频","workflowJson":{"out":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{"audio":["a",1]}},"a":{"class_type":"MiniMaxH3Director"}}},
        {"workflowId":"IV2-图生视频","workflowJson":{"out":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{}},"unused":{"class_type":"CreateVideo","inputs":{"audio":["a",0]}}}},
        {"workflowId":"fasth3-omni-r2v-8step"}]},
        "channels":[{"id":"mujiang-comfyui","interfaceType":"mujiang-comfyui","modelProfiles":[
        {"model":"T2V-文生视频","protocol":"mujiang-comfyui","capability":"video","capabilityConfig":{"video":{}}},
        {"model":"IV2-图生视频","protocol":"mujiang-comfyui","capability":"video"},
        {"model":"fasth3-omni-r2v-8step","protocol":"mujiang-comfyui","capability":"video","capabilityConfig":{"video":{"generateAudio":{"supported":true,"default":false}}}}]},
        {"id":"mujiang-elevenlabs","enabled":false}]}`
	if _, err := store.SaveLocalModelConfigRevision([]byte(cfg), 0); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if _, err := NewRuntime(dir); err != nil {
			t.Fatal(err)
		}
		cfg, rev, err := store.ReadRedactedStoredModelConfig()
		if rev != 3 || err != nil {
			t.Fatalf("revision %d: %v", rev, err)
		}
		profiles := cfg["channels"].([]any)[0].(map[string]any)["modelProfiles"].([]any)
		for i, p := range profiles {
			audio := p.(map[string]any)["capabilityConfig"].(map[string]any)["video"].(map[string]any)["generateAudio"]
			want := map[string]any{"supported": i != 1, "default": i == 0}
			if !reflect.DeepEqual(want, audio) {
				t.Fatalf("profile %d: %v", i, audio)
			}
		}
	}
}
