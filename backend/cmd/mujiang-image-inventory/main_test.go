package main

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"

	"infinite-canvas/backend/internal/model"
)

func TestRegistrationRollbackPreservesObjectAndExistingRow(t *testing.T) {
	root := t.TempDir()
	name := "migration-rehearsal-synthetic"
	work := filepath.Join(root, "backend")
	if err := os.Mkdir(work, 0700); err != nil {
		t.Fatal(err)
	}
	t.Chdir(work)
	old := os.Args
	os.Args = []string{"test", name}
	t.Cleanup(func() { os.Args = old })
	key := "users/test/image/kept.png"
	obj := filepath.Join(root, ".local", name, "resources", filepath.FromSlash(key))
	if err := os.MkdirAll(filepath.Dir(obj), 0700); err != nil {
		t.Fatal(err)
	}
	data := []byte("image already verified by the Python planner")
	if err := os.WriteFile(obj, data, 0600); err != nil {
		t.Fatal(err)
	}
	db, err := gorm.Open(sqlite.Open(":memory:"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	if err := db.AutoMigrate(&model.Resource{}, &model.UserUploadReservation{}, &model.CanvasProject{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Resource{ID: "preexisting", UserID: "test"}).Error; err != nil {
		t.Fatal(err)
	}
	r := registration{ID: "abcdef0123456789abcdef0123456789", Owner: "test", Key: key, Mime: "image/png", Size: int64(len(data)), Width: 1, Height: 1, SHA256: fmt.Sprintf("%x", sha256.Sum256(data))}
	req := request{CreatedAt: time.Now().UTC().Truncate(time.Microsecond), Rows: []registration{r}}
	run := func() error { return db.Transaction(func(tx *gorm.DB) error { return applyRows(tx, req) }) }
	if err := run(); err != nil {
		t.Fatal(err)
	}
	if err := run(); err == nil {
		t.Fatal("occupied object was re-registered")
	}
	req.Undo = true
	req.Rows[0].Copy = true
	if err := db.Model(&model.Resource{}).Where("id = ?", "preexisting").Update("playback_object_key", key).Error; err != nil {
		t.Fatal(err)
	}
	if err := run(); err == nil {
		t.Fatal("removed an imported record whose file was shared")
	}
	if err := db.Model(&model.Resource{}).Where("id = ?", "preexisting").Update("playback_object_key", "").Error; err != nil {
		t.Fatal(err)
	}
	c := model.CanvasProject{ID: "other", UserID: "test", PayloadJSON: `{"nodes":[{"metadata":{"storageKey":"resource:` + r.ID + `"}}]}`}
	if err := db.Create(&c).Error; err != nil {
		t.Fatal(err)
	}
	if err := run(); err == nil {
		t.Fatal("referenced resource was removed")
	}
	if err := db.Delete(&c).Error; err != nil {
		t.Fatal(err)
	}
	if err := run(); err != nil {
		t.Fatal(err)
	}
	var ids []string
	if err := db.Model(&model.Resource{}).Pluck("id", &ids).Error; err != nil {
		t.Fatal(err)
	}
	if len(ids) != 1 || ids[0] != "preexisting" {
		t.Fatalf("remaining resource IDs %v", ids)
	}
	left, err := os.ReadFile(obj)
	if err != nil || !bytes.Equal(left, data) {
		t.Fatalf("original object changed: %v", err)
	}
}

func TestDemoCopyUsesSameDirectoryGuard(t *testing.T) {
	root := t.TempDir()
	name := "demo-workbench-20261129"
	work := filepath.Join(root, "backend")
	dir := filepath.Join(root, ".local", name)
	for _, path := range []string{work, dir} {
		if err := os.MkdirAll(path, 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "open_ai_canvas.db"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	t.Chdir(work)
	old := os.Args
	t.Cleanup(func() { os.Args = old })
	os.Args = []string{"inventory", name}
	for _, write := range []bool{false, true} {
		db, err := openCopy(write)
		if err != nil {
			t.Fatal(err)
		}
		conn, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		conn.Close()
	}
	os.Args[1] = "../" + name
	if _, err := openCopy(true); err == nil {
		t.Fatal("traversal accepted")
	}
	t.Setenv("BEEFTV_DATA_DIR", filepath.Join(root, ".local", "desktop-default"))
	for _, name := range []string{".", "../backend/data", "project-workbench-debug", "project-workbench-debug/nested", "desktop-default", "desktop-default/nested"} {
		os.Args[1] = name
		if _, err := copyDirectory(); err == nil {
			t.Fatalf("protected location accepted: %s", name)
		}
	}
	os.Args[1] = filepath.Join("演示副本", "second copy")
	want := filepath.Join(root, ".local", os.Args[1])
	if got, err := copyDirectory(); err != nil || got != want {
		t.Fatalf("nested copy: got %q, %v", got, err)
	}
}
