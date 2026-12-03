package database

import (
	"testing"

	"infinite-canvas/backend/internal/model"
)

func TestElevenLabsPreviewUpgradeFromV33(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: "file:voice-preview-upgrade?mode=memory&cache=shared"})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err = db.Migrator().DropTable(&model.ElevenLabsPreview{}); err != nil {
		t.Fatal(err)
	}
	if err = RequireLocalSchema(db); err == nil {
		t.Fatal("ready with missing preview table")
	}
	if err = db.Exec("DELETE FROM local_schema_migrations WHERE version >= 34").Error; err != nil {
		t.Fatal(err)
	}
	if err = MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if !db.Migrator().HasTable("eleven_labs_previews") {
		t.Fatal("missing migrated table")
	}
	if err = RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
}
