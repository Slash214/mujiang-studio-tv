package plugins

import (
	"encoding/json"
	"infinite-canvas/backend/internal/modelcatalog"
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
	rt, e := NewRuntime(dir)
	if e != nil {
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
	catalog, err := modelcatalog.PublicCatalogFromLocalSnapshot(raw, New(rt, nil).LookupWorkflow)
	if err != nil {
		t.Fatal(err)
	}
	t.Run("T8PublicAudio", func(t *testing.T) {
		for _, ch := range catalog.Channels {
			if ch.ID != "mujiang-comfyui" {
				continue
			}
			for _, m := range ch.Models {
				if m.ModelKey != "全能 H3 · T8" {
					continue
				}
				encoded, err := json.Marshal(m.CapabilityConfig)
				if err != nil {
					t.Fatal(err)
				}
				var cfg modelcatalog.ModelCapabilityConfig
				if err := json.Unmarshal(encoded, &cfg); err != nil {
					t.Fatal(err)
				}
				if cfg.Video == nil {
					t.Fatal("missing video capability")
				}
				refs := cfg.Video.References
				if refs.MaxAudios != 3 || refs.MinAudioDuration != 2 || refs.MaxAudioDuration != 15 || refs.MaxAudioTotalDuration != 15 || modelcatalog.VideoReferencesForOperation(cfg.Video, "image_to_video").MaxAudios != 3 {
					t.Fatalf("unexpected T8 audio capabilities %+v", refs)
				}
				return
			}
		}
		t.Fatal("T8 missing from public catalog")
	})
	for i, row := range receipt.Models {
		// PR44 is a historical receipt. Only the T8 audio contract has changed since.
		if row.After["id"] == "全能 H3 · T8" {
			video := row.After["capabilityConfig"].(map[string]any)["video"].(map[string]any)
			refs := video["references"].(map[string]any)
			refs["maxImages"], refs["maxAudios"] = 9.0, 3.0
			refs["minAudioDurationSeconds"], refs["maxAudioDurationSeconds"], refs["maxAudioTotalDurationSeconds"] = 2.0, 15.0, 15.0
			video["operationReferences"] = map[string]any{"image_to_video": map[string]any{"maxAudios": 3.0}}
		}
		t.Run(row.Before["id"].(string), func(t *testing.T) {
			if !reflect.DeepEqual(results[i]["after"], row.After) || !reflect.DeepEqual(results[i]["isolatedAuthType"], row.IsolatedAuthType) {
				t.Fatal("snapshot mismatch")
			}
		})
	}
}
