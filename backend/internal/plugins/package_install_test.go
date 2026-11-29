package plugins

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/canvas/capability"
)

func writeSamplePluginDir(t *testing.T, version string) string {
	t.Helper()
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "dist"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "skills", "storyboard-grid"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "extensions"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "dist", "client.js"), []byte("export function activate(ctx) {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "skills", "storyboard-grid", "SKILL.md"), []byte("---\nname: 分镜九宫格\ndescription: 拆解九宫格\n---\n# 分镜九宫格\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "extensions", "index.ts"), []byte("export default function() {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	pkgJSON := `{
		"name": "storyboard-grid-test",
		"version": "` + version + `",
		"description": "测试分镜九宫格插件",
		"author": "BeefTV",
		"pi": {
			"extensions": ["./extensions/index.ts"],
			"skills": ["./skills"]
		},
		"beeftv": {
			"name": "分镜九宫格测试",
			"client": "./dist/client.js",
			"contributes": {
				"canvasNodes": [
					{
						"id": "storyboard-grid-test",
						"label": "分镜九宫格测试",
						"defaultTitle": "分镜九宫格测试",
						"defaultSize": { "width": 520, "height": 420 },
						"renderer": "client"
					}
				]
			}
		}
	}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(pkgJSON), 0o644); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestPackageInstallLifecycleCanvasSyncAndSkillHook(t *testing.T) {
	dataDir := t.TempDir()
	rt, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatalf("NewRuntime failed: %v", err)
	}
	defer capability.BuiltinRegistry().ResetPluginDescriptors()

	svc := New(rt, nil)
	svc.SetPackageFetcher(copyPackageFetcher)
	syncedSkills := map[string]bool{}
	svc.SetSkillSyncHook(func(pluginID, pluginName, version string, skillDirs []string, enabled bool) {
		if enabled && len(skillDirs) > 0 {
			syncedSkills[pluginID] = true
		} else {
			delete(syncedSkills, pluginID)
		}
	})

	srcDir := writeSamplePluginDir(t, "1.0.0")
	view, err := svc.InstallPackage(srcDir, "")
	if err != nil {
		t.Fatalf("InstallPackage failed: %v", err)
	}
	if view.Manifest.ID != "storyboard-grid-test" || view.Status != StatusEnabled || view.Source != OriginPackage {
		t.Fatalf("unexpected installed view: %#v", view)
	}
	if !syncedSkills["storyboard-grid-test"] {
		t.Fatal("expected skill sync hook to be called with enabled=true")
	}
	if _, ok := capability.BuiltinRegistry().Resolve("storyboard-grid-test"); !ok {
		t.Fatal("expected storyboard-grid-test canvas node descriptor to be registered")
	}
	enabledPkgs := svc.EnabledPackages()
	foundEnabled := false
	for _, p := range enabledPkgs {
		if p.ID == "storyboard-grid-test" && p.Client == "./dist/client.js" {
			foundEnabled = true
		}
	}
	if !foundEnabled {
		t.Fatalf("expected storyboard-grid-test in EnabledPackages, got %#v", enabledPkgs)
	}

	resolvedPath, mimeType, err := svc.ResolvePackageFile("storyboard-grid-test", "dist/client.js")
	if err != nil || resolvedPath == "" || mimeType != "application/javascript; charset=utf-8" {
		t.Fatalf("ResolvePackageFile failed: path=%q mime=%q err=%v", resolvedPath, mimeType, err)
	}
	if _, _, err := svc.ResolvePackageFile("storyboard-grid-test", "../escape.js"); err == nil {
		t.Fatal("expected path traversal to be rejected")
	}
	if _, _, err := svc.ResolvePackageFile("storyboard-grid-test", "extensions/index.ts"); err == nil {
		t.Fatal("expected non-web file extension .ts to be rejected")
	}

	disabledView, err := svc.SetEnabled("storyboard-grid-test", false)
	if err != nil || disabledView.Status != StatusDisabled {
		t.Fatalf("SetEnabled(false) failed: %#v, err=%v", disabledView, err)
	}
	if _, ok := capability.BuiltinRegistry().Resolve("storyboard-grid-test"); ok {
		t.Fatal("expected canvas node descriptor to be removed when plugin is disabled")
	}
	if syncedSkills["storyboard-grid-test"] {
		t.Fatal("expected skill hook to remove skills when plugin is disabled")
	}

	if _, err := svc.SetEnabled("storyboard-grid-test", true); err != nil {
		t.Fatalf("SetEnabled(true) failed: %v", err)
	}
	invalidView, err := svc.SetLoadError("storyboard-grid-test", "Extension syntax error")
	if err != nil || invalidView.Status != StatusInvalid || invalidView.Error != "Extension syntax error" {
		t.Fatalf("SetLoadError failed: %#v, err=%v", invalidView, err)
	}
	if _, ok := capability.BuiltinRegistry().Resolve("storyboard-grid-test"); ok {
		t.Fatal("expected canvas node descriptor to be removed when plugin enters StatusInvalid")
	}

	if err := svc.Uninstall("storyboard-grid-test"); err != nil {
		t.Fatalf("Uninstall failed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dataDir, "plugins", "storyboard-grid-test")); !os.IsNotExist(err) {
		t.Fatalf("expected installed package dir to be removed on uninstall, err=%v", err)
	}
}

// copyPackageFetcher stands in for npm: it lays the package out exactly where
// `npm install --prefix` would, using the local directory.
func copyPackageFetcher(_ context.Context, spec, _ string, prefixDir string) (string, error) {
	srcDir := spec
	raw, err := os.ReadFile(filepath.Join(srcDir, "package.json"))
	if err != nil {
		return "", err
	}
	var pkg struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(raw, &pkg); err != nil {
		return "", err
	}
	root := filepath.Join(prefixDir, "node_modules", filepath.FromSlash(pkg.Name))
	if err := os.CopyFS(root, os.DirFS(srcDir)); err != nil {
		return "", err
	}
	return root, nil
}

func TestInstallPackageReplacesPreviousVersionAndKeepsItOnFailure(t *testing.T) {
	rt, err := NewRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer capability.BuiltinRegistry().ResetPluginDescriptors()
	svc := New(rt, nil)
	svc.SetPackageFetcher(copyPackageFetcher)
	if _, err := svc.InstallPackage(writeSamplePluginDir(t, "1.0.0"), ""); err != nil {
		t.Fatal(err)
	}
	updated, err := svc.InstallPackage(writeSamplePluginDir(t, "1.1.0"), "")
	if err != nil || updated.Manifest.Version != "1.1.0" {
		t.Fatalf("update: %#v err=%v", updated.Manifest, err)
	}
	broken := writeSamplePluginDir(t, "1.2.0")
	if err := os.Remove(filepath.Join(broken, "dist", "client.js")); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.InstallPackage(broken, ""); err == nil {
		t.Fatal("expected a package with a missing client entry to be rejected")
	}
	var current EnabledPackageView
	for _, item := range svc.EnabledPackages() {
		if item.ID == "storyboard-grid-test" {
			current = item
		}
	}
	if current.Version != "1.1.0" {
		t.Fatalf("expected 1.1.0 to stay installed, got %#v", current)
	}
	if _, err := os.Stat(filepath.Join(current.PackageDir, "dist", "client.js")); err != nil {
		t.Fatalf("installed files of 1.1.0 must survive a failed update: %v", err)
	}
}

func TestPlainPiPackageListsEmptyPermissions(t *testing.T) {
	rt, err := NewRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer capability.BuiltinRegistry().ResetPluginDescriptors()
	svc := New(rt, nil)
	svc.SetPackageFetcher(copyPackageFetcher)
	dir := t.TempDir()
	if err := os.MkdirAll(filepath.Join(dir, "extensions"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "extensions", "index.js"), []byte("export default function () {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	pkg := `{"name":"plain-pi-tools","version":"1.0.0","pi":{"extensions":["./extensions/index.js"]}}`
	if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatal(err)
	}
	view, err := svc.InstallPackage(dir, "")
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(view.Manifest)
	if err != nil {
		t.Fatal(err)
	}
	var manifest struct {
		Permissions *[]string `json:"permissions"`
	}
	if err := json.Unmarshal(encoded, &manifest); err != nil {
		t.Fatal(err)
	}
	if manifest.Permissions == nil || len(*manifest.Permissions) != 0 {
		t.Fatalf("plain pi package must list permissions as [], got %s", encoded)
	}
}

func TestInstallPackageRejectsUnknownRegistry(t *testing.T) {
	rt, err := NewRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	svc := New(rt, nil)
	svc.SetPackageFetcher(copyPackageFetcher)
	if _, err := svc.InstallPackage(writeSamplePluginDir(t, "1.0.0"), "https://registry.example.com"); err == nil {
		t.Fatal("expected registries outside the market choices to be rejected")
	}
}

// TestNpmPackageFetcherInstallsLocalDirectory runs the real npm argument list.
func TestNpmPackageFetcherInstallsLocalDirectory(t *testing.T) {
	if _, err := exec.LookPath("npm"); err != nil {
		t.Skip("npm is not on PATH")
	}
	src := writeSamplePluginDir(t, "1.0.0")
	prefix := t.TempDir()
	root, err := NpmPackageFetcher(nil)(context.Background(), src, NpmjsRegistry, prefix)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Lstat(root)
	if err != nil || info.Mode()&os.ModeSymlink != 0 {
		t.Fatalf("expected a copied package directory, got %v err=%v", info, err)
	}
	if _, err := os.Stat(filepath.Join(root, "dist", "client.js")); err != nil {
		t.Fatalf("expected package files to be installed: %v", err)
	}
}

func TestInstallPackagePromotesNpmPackageContentsToPluginRoot(t *testing.T) {
	dataDir := t.TempDir()
	rt, err := NewRuntime(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer capability.BuiltinRegistry().ResetPluginDescriptors()
	svc := New(rt, nil)
	svc.SetPackageFetcher(func(_ context.Context, spec, _ string, prefixDir string) (string, error) {
		root, err := copyPackageFetcher(context.Background(), spec, "", prefixDir)
		if err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(prefixDir, "package.json"), []byte(`{"private":true,"dependencies":{"pkg":"1.0.0"}}`), 0o644); err != nil {
			return "", err
		}
		if err := os.MkdirAll(filepath.Join(prefixDir, "node_modules", "hoisted-dep"), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(prefixDir, "node_modules", "hoisted-dep", "index.js"), []byte("export const x = 1;\n"), 0o644); err != nil {
			return "", err
		}
		if err := os.MkdirAll(filepath.Join(prefixDir, "node_modules", "shared-dep"), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(prefixDir, "node_modules", "shared-dep", "version.txt"), []byte("hoisted"), 0o644); err != nil {
			return "", err
		}
		if err := os.MkdirAll(filepath.Join(root, "node_modules", "shared-dep"), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(root, "node_modules", "shared-dep", "version.txt"), []byte("nested"), 0o644); err != nil {
			return "", err
		}
		if err := os.MkdirAll(filepath.Join(prefixDir, "node_modules", "@acme", "helper"), 0o755); err != nil {
			return "", err
		}
		if err := os.WriteFile(filepath.Join(prefixDir, "node_modules", "@acme", "helper", "index.js"), []byte("export const h = 1;\n"), 0o644); err != nil {
			return "", err
		}
		return root, nil
	})

	src := writeSamplePluginDir(t, "1.0.0")
	if _, err := svc.InstallPackage(src, ""); err != nil {
		t.Fatalf("InstallPackage failed: %v", err)
	}
	installRoot := filepath.Join(dataDir, "plugins", "storyboard-grid-test")
	if _, err := os.Stat(filepath.Join(installRoot, "dist", "client.js")); err != nil {
		t.Fatalf("expected dist/client.js directly under plugin root %q: %v", installRoot, err)
	}
	if _, err := os.Stat(filepath.Join(installRoot, "node_modules", "storyboard-grid-test")); !os.IsNotExist(err) {
		t.Fatalf("expected package itself not nested under node_modules/<id>, err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(installRoot, "node_modules", "hoisted-dep", "index.js")); err != nil {
		t.Fatalf("expected hoisted runtime dependency preserved under plugin root node_modules: %v", err)
	}
	sharedBytes, err := os.ReadFile(filepath.Join(installRoot, "node_modules", "shared-dep", "version.txt"))
	if err != nil || string(sharedBytes) != "nested" {
		t.Fatalf("expected package's own nested dep to win over hoisted dep, got %q err=%v", string(sharedBytes), err)
	}
	if _, err := os.Stat(filepath.Join(installRoot, "node_modules", "@acme", "helper", "index.js")); err != nil {
		t.Fatalf("expected scoped dependency preserved under plugin root node_modules: %v", err)
	}
	var enabled EnabledPackageView
	for _, item := range svc.EnabledPackages() {
		if item.ID == "storyboard-grid-test" {
			enabled = item
		}
	}
	if filepath.Clean(enabled.PackageDir) != filepath.Clean(installRoot) {
		t.Fatalf("PackageDir = %q, want plugin root %q", enabled.PackageDir, installRoot)
	}

	// Scoped npm package should also flatten into plugins/<id> and preserve sibling scoped deps.
	scopedSrc := t.TempDir()
	writePluginFolder(t, scopedSrc, map[string]string{
		"dist/client.js": "export function activate() {}\n",
		"package.json": `{
  "name": "@acme/scoped-demo",
  "version": "1.0.0",
  "beeftv": {
    "name": "Scoped Demo",
    "client": "./dist/client.js"
  }
}`,
	})
	if _, err := svc.InstallPackage(scopedSrc, ""); err != nil {
		t.Fatalf("InstallPackage scoped failed: %v", err)
	}
	scopedRoot := filepath.Join(dataDir, "plugins", "acme-scoped-demo")
	if _, err := os.Stat(filepath.Join(scopedRoot, "dist", "client.js")); err != nil {
		t.Fatalf("expected scoped package dist/client.js at root %q: %v", scopedRoot, err)
	}
	if _, err := os.Stat(filepath.Join(scopedRoot, "node_modules", "@acme", "scoped-demo")); !os.IsNotExist(err) {
		t.Fatalf("expected scoped package not nested under node_modules/@acme/scoped-demo, err=%v", err)
	}
	if _, err := os.Stat(filepath.Join(scopedRoot, "node_modules", "@acme", "helper", "index.js")); err != nil {
		t.Fatalf("expected sibling scoped dep preserved: %v", err)
	}
}
