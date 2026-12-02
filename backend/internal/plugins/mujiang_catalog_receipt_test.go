package plugins

import (
	"encoding/json"
	"infinite-canvas/backend/internal/workspace"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestComfyPublicCatalogMigrationReceipt(t *testing.T) {
	dataPath := "../../../docs/mujiang/evidence/pr44/comfyui-public-catalog.json"
	blob, e := os.ReadFile(dataPath)
	if e != nil {
		t.Fatal(e)
	}
	var receipt struct {
		Models []struct {
			Before, After    map[string]any
			IsolatedAuthType any
		}
	}
	if e = json.Unmarshal(blob, &receipt); e != nil {
		t.Fatal(e)
	}
	var items []map[string]any
	for _, row := range receipt.Models {
		items = append(items, row.Before)
	}
	if len(items) != 16 {
		t.Fatalf("unexpected count %d", len(items))
	}
	root, e := filepath.Abs("../../../plugin-packages")
	if e != nil {
		t.Fatal(e)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", root)
	dir := t.TempDir()
	store, e := workspace.NewProviderConfig(dir)
	if e != nil {
		t.Fatal(e)
	}
	var profiles, models []any
	for _, item := range items {
		p := map[string]any{"model": item["id"]}
		for _, key := range []string{"displayName", "capability", "capabilityConfig", "protocol"} {
			p[key] = item[key]
		}
		models = append(models, item["id"])
		profiles = append(profiles, p)
	}
	channel := map[string]any{"id": "mujiang-comfyui", "name": "ComfyUI", "interfaceType": "mujiang-comfyui", "enabled": true, "models": models, "modelProfiles": profiles, "apiKey": "synthetic-preservation-check"}
	cfg := map[string]any{"channels": []any{channel}}
	data, _ := json.Marshal(cfg)
	if e = store.SaveLocalModelConfig(data); e != nil {
		t.Fatal(e)
	}
	if _, e = NewRuntime(dir); e != nil {
		t.Fatal(e)
	}
	out, rev, e := store.ReadRedactedStoredModelConfig()
	if e != nil {
		t.Fatal(e)
	}
	if _, e = NewRuntime(dir); e != nil {
		t.Fatal(e)
	}
	_, recheck, e := store.ReadRedactedStoredModelConfig()
	if e != nil || recheck != rev {
		t.Fatal("not idempotent")
	}
	var results []map[string]any
	for _, c := range out["channels"].([]any) {
		ch := c.(map[string]any)
		if ch["id"] != "mujiang-comfyui" {
			continue
		}
		for i, raw := range ch["modelProfiles"].([]any) {
			p := raw.(map[string]any)
			after := map[string]any{"id": p["model"]}
			for _, key := range []string{"displayName", "capability", "protocol", "capabilityConfig"} {
				after[key] = p[key]
			}
			results = append(results, map[string]any{"id": p["model"], "before": items[i], "after": after, "publicFieldsChanged": !reflect.DeepEqual(items[i], after), "isolatedAuthType": p["authType"]})
		}
	}
	if len(results) != 16 {
		t.Fatal("missing rows")
	}
	raw, e := store.ReadLocalModelConfig()
	if e != nil {
		t.Fatal(e)
	}
	var decrypted struct{ Channels []struct{ ID, APIKey string } }
	if json.Unmarshal(raw, &decrypted) != nil {
		t.Fatal("parse")
	}
	for _, ch := range decrypted.Channels {
		if ch.ID == "mujiang-comfyui" && ch.APIKey != "synthetic-preservation-check" {
			t.Fatal("fixture credential changed")
		}
	}
	for i, row := range receipt.Models {
		if !reflect.DeepEqual(results[i]["after"], row.After) || !reflect.DeepEqual(results[i]["isolatedAuthType"], row.IsolatedAuthType) {
			t.Errorf("snapshot mismatch for %s", row.Before["id"])
		}
	}
}
