package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/workspace"
)

const modelID = "fasth3-omni-r2v-8step"

func TestInterruptedRegistrationAndRollback(t *testing.T) {
	for _, finish := range []string{"apply", "rollback", "rollback-interrupted", "config-conflict"} {
		t.Run(finish, func(t *testing.T) {
			dir := t.TempDir()
			// A legacy unversioned document exercises dry-run without an encryption rewrite.
			cfg := map[string]any{"comfyUI": map[string]any{"enabled": true, "baseUrl": "http://localhost:1234", "workflows": []any{map[string]any{"workflowId": modelID}}}}
			body, _ := json.Marshal(cfg)
			path := filepath.Join(dir, workspace.LocalProviderConfigFile)
			if err := os.WriteFile(path, body, 0600); err != nil {
				t.Fatal(err)
			}
			store, err := workspace.NewProviderConfig(dir)
			if err != nil {
				t.Fatal(err)
			}
			p, next, err := snapshot(store)
			if err != nil || !p.Create {
				t.Fatal("missing plan", err)
			}
			still, err := os.ReadFile(path)
			if err != nil || string(still) != string(body) {
				t.Fatal("dry-run wrote config")
			}
			db, err := sql.Open("sqlite3", filepath.Join(dir, "test.db"))
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			if _, err = db.Exec("CREATE TABLE canvas_projects(id TEXT PRIMARY KEY,payload_json TEXT,revision INTEGER); INSERT INTO canvas_projects VALUES('a','original-test-payload',4)"); err != nil {
				t.Fatal(err)
			}
			req := request{p, []row{{"a", 4, hash([]byte("original-test-payload")), "replacement-test-payload"}}}
			tx, err := db.Begin()
			if err != nil {
				t.Fatal(err)
			}
			if err = prepare(tx, store, dir, req); err != nil {
				t.Fatal(err)
			}
			if err = tx.Commit(); err != nil {
				t.Fatal(err)
			}
			var ciphertext string
			if err = db.QueryRow("SELECT journal FROM mujiang_comfyui_migration").Scan(&ciphertext); err != nil || !strings.HasPrefix(ciphertext, "enc:v1:") || strings.Contains(ciphertext, "test-payload") {
				t.Fatal("journal encryption")
			}
			updated, _ := json.Marshal(next)
			if _, err = store.SaveLocalModelConfigRevision(updated, p.Revision); err != nil {
				t.Fatal(err)
			}
			if finish == "config-conflict" {
				next["unrelated"] = "later edit"
				b, _ := json.Marshal(next)
				if _, err = store.SaveLocalModelConfigRevision(b, p.Revision+1); err != nil {
					t.Fatal(err)
				}
				if _, err = transition(db, store, dir, "apply", request{}); !errors.Is(err, conflict) {
					t.Fatal("missed config revision conflict", err)
				}
				raw, v, err := current(db, "a")
				if err != nil || raw != "original-test-payload" || v != 4 {
					t.Fatal("canvas committed on conflict")
				}
				return
			}
			action := finish
			if finish == "rollback-interrupted" {
				action = "rollback"
				if _, err = db.Exec("UPDATE mujiang_comfyui_migration SET phase='undo-pending'"); err != nil {
					t.Fatal(err)
				}
				if _, err = changeConfig(store, p, "undo-pending", true); err != nil {
					t.Fatal(err)
				}
			}
			r, err := transition(db, store, dir, action, request{})
			if err != nil {
				t.Fatal(err)
			}
			if finish == "apply" {
				if r.ChangedChannels != 0 || r.ChangedCanvases != 1 {
					t.Fatal("incorrect resume counts")
				}
				if r, err = transition(db, store, dir, "apply", request{}); err != nil || r.ChangedCanvases != 0 || r.ChangedChannels != 0 {
					t.Fatal("apply retry", err)
				}
				if _, err = db.Exec("UPDATE canvas_projects SET revision=9"); err != nil {
					t.Fatal(err)
				}
				if _, err = transition(db, store, dir, "rollback", request{}); !errors.Is(err, conflict) {
					t.Fatal("missed canvas conflict", err)
				}
				_, rev, err := store.ReadRedactedStoredModelConfig()
				if err != nil || rev != p.Revision+1 {
					t.Fatal("config overwritten")
				}
				if _, err = db.Exec("UPDATE canvas_projects SET revision=5"); err != nil {
					t.Fatal(err)
				}
				r, err = transition(db, store, dir, "rollback", request{})
				if err != nil {
					t.Fatal(err)
				}
			}
			expected := 1
			if finish == "rollback-interrupted" {
				expected = 0
			}
			if r.ChangedChannels != expected {
				t.Fatal("rollback registration count")
			}
			if r, err = transition(db, store, dir, "rollback", request{}); err != nil || r.ChangedCanvases != 0 || r.ChangedChannels != 0 {
				t.Fatal("rollback retry", err)
			}
			cfg, rev, err := store.ReadRedactedStoredModelConfig()
			if err != nil || configHash(cfg) != p.BeforeHash || rev != p.Revision+2 {
				t.Fatal("config restore", err)
			}
			raw, v, err := current(db, "a")
			if err != nil || raw != "original-test-payload" || v != 4 {
				t.Fatal("canvas restore", err)
			}
		})
	}
}
func TestCompleteChannelPreservesUserFieldsAndDisabledModels(t *testing.T) {
	profile := func(id string) map[string]any {
		return map[string]any{"model": id, "capability": "video", "authType": "none", "protocol": workspace.MujiangComfyUIChannelID}
	}
	candidate := map[string]any{"modelProfiles": []any{profile("active"), profile("disabled"), profile("missing")}}
	active := profile("active")
	active["displayName"] = "custom title"
	saved := map[string]any{"id": workspace.MujiangComfyUIChannelID, "name": "my channel", "models": []any{"active"}, "modelProfiles": []any{active, profile("disabled")}}
	config := map[string]any{"channels": []any{saved}}
	p := preview{BeforeHash: configHash(config), Delta: map[string]arrayShape{}}
	if err := completeChannel(&p, saved, candidate); err != nil {
		t.Fatal(err)
	}
	if len(p.Models) != 2 || p.Models[0] != "active" || p.Models[1] != "missing" || saved["name"] != "my channel" || saved["modelProfiles"].([]any)[0].(map[string]any)["displayName"] != "custom title" {
		t.Fatal("incorrect channel merge")
	}
	if err := undoExtensions(config, p); err != nil {
		t.Fatal("could not reverse only the added entries", err)
	}
	active["protocol"] = "different"
	if err := completeChannel(&p, saved, candidate); !errors.Is(err, conflict) {
		t.Fatal("protocol conflict lost")
	}
}
