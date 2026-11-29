package workspace

import (
	"bytes"
	"errors"
	"os"
	"testing"
)

func TestReadRedactedStoredModelConfig(t *testing.T) {
	dir := t.TempDir()
	store, err := NewProviderConfig(dir)
	if err != nil {
		t.Fatal(err)
	}
	snapshot, revision, err := store.ReadRedactedStoredModelConfig()
	if err != nil || revision != 0 || len(snapshot) != 0 {
		t.Fatal("missing workspace should yield an empty snapshot", err)
	}
	legacy := []byte(`{"schemaVersion":1,"revision":7,"config":{"custom":{"apiKey":"fixture"},"untouched":true}}`)
	if err := os.WriteFile(store.path(), legacy, 0600); err != nil {
		t.Fatal(err)
	}
	snapshot, revision, err = store.ReadRedactedStoredModelConfig()
	if err != nil || revision != 7 || len(snapshot) != 2 || snapshot["untouched"] != true ||
		snapshot["custom"].(map[string]any)["apiKey"] != RedactedSecret {
		t.Fatal("stored snapshot must contain only redacted saved fields", err)
	}
	after, err := os.ReadFile(store.path())
	entries, dirErr := os.ReadDir(dir)
	if err != nil || dirErr != nil || len(entries) != 1 || !bytes.Equal(legacy, after) {
		t.Fatal("snapshot modified the legacy workspace", err, dirErr)
	}
	if err := os.Rename(store.path(), store.backupPath()); err != nil {
		t.Fatal(err)
	}
	snapshot, _, err = store.ReadRedactedStoredModelConfig()
	if !errors.Is(err, ErrMalformedProviderConfig) || snapshot != nil {
		t.Fatal("backup recovery should require explicit repair")
	}
	if _, err := os.Stat(store.path()); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("read restored missing primary")
	}
}
