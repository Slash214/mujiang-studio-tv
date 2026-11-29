package plugins

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/model"
)

// Exercise both CLI stages against a newly migrated SQLite workspace. No
// browser, provider credentials, external API, or existing artwork is needed.
func TestElevenLabsMigrationLifecycle(t *testing.T) {
	dir := filepath.Join(t.TempDir(), ".local", "demo-workbench-20261129")
	db, err := database.Open(database.Config{DataDir: dir})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err = database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var owner model.Workspace
	if err = db.First(&owner).Error; err != nil {
		t.Fatal(err)
	}
	names := strings.Fields("归容 柳沐瑶 风清雁 江寒 许尽欢 萧然 云谦 乌笠 云笙 阿蒲 金簪 淮朝 风怜 旁白")
	if err := db.Create(&model.Resource{ID: "portrait", UserID: owner.ID, Kind: "image", Status: model.ResourceStatusReady}).Error; err != nil {
		t.Fatal(err)
	}
	var nodes []map[string]any
	var mapping strings.Builder
	for i, name := range names {
		fmt.Fprintf(&mapping, "| %s | 1 | `%020d` |\n", name, i+1)
		if i < 12 {
			storage := "image:old"
			if i == 11 {
				storage = "resource:portrait"
			}
			nodes = append(nodes, map[string]any{"id": fmt.Sprint(i), "type": "image", "title": "角色_" + name, "width": 160,
				"position": map[string]int{"x": 0, "y": 300 * i}, "metadata": map[string]string{"storageKey": storage}})
		}
	}
	raw, err := json.Marshal(map[string]any{"id": "demo", "nodes": nodes, "projectId": "", "connections": []any{}})
	if err != nil {
		t.Fatal(err)
	}
	canvas := model.CanvasProject{ID: "demo", UserID: owner.ID, Revision: 1, PayloadJSON: string(raw)}
	if err = db.Create(&canvas).Error; err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "selected.md")
	if err = os.WriteFile(path, []byte(mapping.String()), 0600); err != nil {
		t.Fatal(err)
	}
	python, err := exec.LookPath("python")
	if err != nil {
		python, err = exec.LookPath("python3")
	}
	if err != nil {
		t.Fatal("Python 3 required for migration CLI tests")
	}
	t.Setenv("PYTHONUTF8", "1")
	run := func(stage, action string, wantOK bool, more ...string) []byte {
		t.Helper()
		args := []string{"../../../scripts/mujiang/elevenlabs-migrate.py", stage, action, "--workspace", dir, "--canvas", "demo"}
		out, err := exec.Command(python, append(args, more...)...).CombinedOutput()
		if (err == nil) != wantOK {
			t.Fatalf("%s %s: %v %s", stage, action, err, out)
		}
		return out
	}
	dry := func(stage string, more ...string) string {
		t.Helper()
		var report struct {
			PlanID, ImageAction, AccountValidation string
			MissingImages                          []struct{ Role, NodeID string }
		}
		if err := json.Unmarshal(run(stage, "dry-run", true, more...), &report); err != nil {
			t.Fatal(err)
		}
		if len(report.PlanID) != 64 || len(report.MissingImages) != 11 || report.MissingImages[0].Role != names[0] || !strings.Contains(report.ImageAction, "rebind-local-images") {
			t.Fatal("incomplete migration warning")
		}
		if stage == "B" && report.AccountValidation != "待用户账号验证" {
			t.Fatal("unverified voices not identified")
		}
		return report.PlanID
	}
	count := func(table string, want int64) {
		t.Helper()
		var n int64
		if err := db.Table(table).Count(&n).Error; err != nil || n != want {
			t.Fatalf("%s count %d want %d: %v", table, n, want, err)
		}
	}
	a := dry("A")
	count("projects", 0)
	run("A", "apply", false, "--plan-id", strings.Repeat("0", 64))
	run("A", "apply", true, "--plan-id", a)
	count("assets", 12)
	count("asset_representations", 1)
	run("A", "apply", true, "--plan-id", a)
	count("projects", 1)
	b := dry("B", "--confirmed-map", path)
	count("character_voice_bindings", 0)
	run("B", "apply", true, "--plan-id", b)
	count("character_voice_bindings", 14)
	count("assets", 14)
	run("A", "rollback", false, "--plan-id", a)
	count("character_voice_bindings", 14)
	run("B", "rollback", true, "--plan-id", b)
	count("assets", 12)
	count("voice_profiles", 0)
	run("A", "rollback", true, "--plan-id", a)
	count("projects", 0)
	count("assets", 0)
	if err = db.First(&canvas, "id=?", "demo").Error; err != nil || canvas.ProjectID != "" || canvas.PayloadJSON != string(raw) || canvas.Revision <= 1 {
		t.Fatal("original canvas not restored", err)
	}
}
