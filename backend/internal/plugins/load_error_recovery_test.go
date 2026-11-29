package plugins

import (
	"os"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/canvas/capability"
)

func TestInstalledPackagePluginRecoversFromTransientFetchAndOnDiskUpdate(t *testing.T) {
	officialDir := t.TempDir()
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", officialDir)

	dataDir := t.TempDir()
	defer capability.BuiltinRegistry().ResetPluginDescriptors()

	rt, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	svc := New(rt, nil)
	svc.SetPackageFetcher(copyPackageFetcher)
	installed, err := svc.InstallPackage(writeSamplePluginDir(t, "1.0.0"), "")
	if err != nil || installed.Status != StatusEnabled {
		t.Fatalf("InstallPackage: %+v err=%v", installed, err)
	}

	// Transient dynamic-import fetch failure clears on startup.
	if _, err := svc.SetLoadError("storyboard-grid-test", "TypeError: Failed to fetch dynamically imported module: http://127.0.0.1:60123/api/plugins/storyboard-grid-test/files/dist/client.js"); err != nil {
		t.Fatal(err)
	}
	restarted, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	restartedSvc := New(restarted, nil)
	view, found := ByID(restartedSvc.List(), "storyboard-grid-test")
	if !found || view.Status != StatusEnabled || view.Error != "" {
		t.Fatalf("package plugin did not clear transient fetch LoadError: %+v", view)
	}

	// Genuine syntax error stays invalid on same SHA, then clears when package files change on disk.
	if _, err := restartedSvc.SetLoadError("storyboard-grid-test", "ReferenceError: brokenSymbol is not defined"); err != nil {
		t.Fatal(err)
	}
	sameSHA, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	invalidView, _ := ByID(New(sameSHA, nil).List(), "storyboard-grid-test")
	if invalidView.Status != StatusInvalid {
		t.Fatalf("expected unchanged package to keep ReferenceError, got %+v", invalidView)
	}

	var pkgRoot string
	sameSHA.mu.RLock()
	pkgRoot = sameSHA.plugins["storyboard-grid-test"].PackageDir
	sameSHA.mu.RUnlock()
	if err := os.WriteFile(filepath.Join(pkgRoot, "dist", "client.js"), []byte("export function activate() { return 'fixed'; }\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	afterFix, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	fixedView, _ := ByID(New(afterFix, nil).List(), "storyboard-grid-test")
	if fixedView.Status != StatusEnabled || fixedView.Error != "" {
		t.Fatalf("expected updated package SHA on disk to clear LoadError, got %+v", fixedView)
	}
}
