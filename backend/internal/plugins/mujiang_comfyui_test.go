package plugins

import (
	"context"
	"encoding/json"
	"os/exec"
	"path/filepath"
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
	err = store.SaveLocalModelConfig([]byte(`{"comfyUI":{"workflows":[{"workflowId":"IV2-图生视频","usageSlot":"video_i2v","capability":"video","workflowJson":{"7":{"class_type":"SaveVideo"}}},{"workflowId":"Qwen","capability":"image"}]}}`))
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
		if method == "models" && (len(rows) != 2 || rows[0]["workflowJson"] != nil) {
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
