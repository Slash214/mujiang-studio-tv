// Offline companion to scripts/mujiang/migrate-comfyui-nodes.py.
// Only counts, preset model IDs, revisions and hashes cross the output boundary.
package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"

	_ "github.com/mattn/go-sqlite3"
	"infinite-canvas/backend/internal/workspace"
)

var conflict = errors.New("workspace changed or same-ID channel conflicts")

type preview struct {
	Revision              int64
	BeforeHash, AfterHash string
	Create                bool
	Delta                 map[string]arrayShape
	Models                []string
}
type row struct {
	ID                string
	Revision          int64
	BeforeHash, After string
}
type request struct {
	Config preview
	Rows   []row
}
type result struct {
	Phase                            string
	Config                           preview
	ChangedCanvases, ChangedChannels int
}

func hash(value []byte) string { return fmt.Sprintf("%x", sha256.Sum256(value)) }
func configHash(v any) string  { b, _ := json.Marshal(v); return hash(b) }

// The inverse records only the prior length and representation of extended arrays.
type arrayShape struct {
	Present, Null bool
	Length        int
}

func shape(m map[string]any, k string) arrayShape {
	v, ok := m[k]
	a, _ := v.([]any)
	return arrayShape{ok, v == nil, len(a)}
}
func snapshot(store *workspace.ProviderConfig) (preview, map[string]any, error) {
	cfg, rev, err := store.ReadRedactedStoredModelConfig()
	if err != nil {
		return preview{}, nil, err
	}
	p := preview{Revision: rev, BeforeHash: configHash(cfg), Models: []string{}}
	p.AfterHash = p.BeforeHash
	channel := workspace.MujiangComfyUIChannel(cfg)
	if channel == nil {
		return p, cfg, nil
	}
	channels, ok := cfg["channels"].([]any)
	if !ok && cfg["channels"] != nil {
		return preview{}, nil, conflict
	}
	p.Delta = map[string]arrayShape{}
	found := false
	for _, item := range channels {
		saved, _ := item.(map[string]any)
		if saved["id"] != workspace.MujiangComfyUIChannelID {
			continue
		}
		if found || saved["interfaceType"] != workspace.MujiangComfyUIChannelID {
			return preview{}, nil, conflict
		}
		found = true
		if saved["enabled"] != true || saved["baseUrl"] != channel["baseUrl"] {
			return preview{}, nil, conflict
		}
		if err := completeChannel(&p, saved, channel); err != nil {
			return preview{}, nil, err
		}
	}
	if !found {
		p.Delta["channels"] = shape(cfg, "channels")
		cfg["channels"] = append(channels, channel)
		p.Create = true
		p = registered(p, channel)
	}
	p.AfterHash = configHash(cfg)
	return p, cfg, nil
}
func registered(p preview, channel map[string]any) preview {
	for _, id := range channel["models"].([]any) {
		p.Models = append(p.Models, id.(string))
	}
	sort.Strings(p.Models)
	return p
}

func completeChannel(p *preview, saved, candidate map[string]any) error {
	models, ok := saved["models"].([]any)
	if !ok && saved["models"] != nil {
		return conflict
	}
	profiles, ok := saved["modelProfiles"].([]any)
	if !ok && saved["modelProfiles"] != nil {
		return conflict
	}
	enabled := map[string]bool{}
	for _, v := range models {
		id, ok := v.(string)
		if !ok {
			return conflict
		}
		enabled[id] = true
	}
	byID := map[string]map[string]any{}
	for _, v := range profiles {
		profile, _ := v.(map[string]any)
		id, _ := profile["model"].(string)
		if id == "" || byID[id] != nil {
			return conflict
		}
		byID[id] = profile
	}
	for _, v := range candidate["modelProfiles"].([]any) {
		wanted := v.(map[string]any)
		id := wanted["model"].(string)
		existing := byID[id]
		if existing != nil && !enabled[id] {
			continue
		} // Saved profile intentionally omitted from enabled models.
		if existing != nil {
			for _, k := range []string{"capability", "protocol", "authType"} {
				if existing[k] != wanted[k] {
					return conflict
				}
			}
		} else {
			profiles = append(profiles, wanted)
		}
		if !enabled[id] {
			models = append(models, id)
		}
		p.Models = append(p.Models, id)
	}
	for k, values := range map[string][]any{"models": models, "modelProfiles": profiles} {
		prior := shape(saved, k)
		if len(values) > prior.Length {
			p.Delta[k] = prior
			saved[k] = values
		}
	}
	sort.Strings(p.Models)
	return nil
}

func run() (result, error) {
	var r result
	if len(os.Args) != 3 {
		return r, errors.New("expected offline directory and operation")
	}
	root, err := filepath.EvalSymlinks(os.Args[1])
	if err != nil {
		return r, err
	}
	root, err = filepath.Abs(root)
	if err != nil {
		return r, err
	}
	if filepath.Base(filepath.Dir(root)) != ".local" || !strings.HasPrefix(filepath.Base(root), "migration-rehearsal-") {
		return r, errors.New("expected rehearsal copy")
	}
	op := os.Args[2]
	if op != "inspect" && op != "apply" && op != "rollback" {
		return r, errors.New("invalid operation")
	}
	dbPath := filepath.Join(root, "open_ai_canvas.db")
	for _, name := range []string{dbPath, dbPath + "-wal", dbPath + "-shm", dbPath + "-journal", filepath.Join(root, workspace.LocalProviderConfigFile), filepath.Join(root, workspace.LocalProviderConfigFile+".bak"), filepath.Join(root, ".settings-key")} {
		st, e := os.Lstat(name)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil || !st.Mode().IsRegular() || !independentFile(name) {
			return r, errors.New("expected independent regular files")
		}
	}
	path := filepath.ToSlash(dbPath)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	mode := "rw"
	if op == "inspect" {
		mode = "ro"
	}
	uri := url.URL{Scheme: "file", Path: path, RawQuery: "mode=" + mode + "&_busy_timeout=5000&_txlock=immediate"}
	db, err := sql.Open("sqlite3", uri.String())
	if err != nil {
		return r, err
	}
	defer db.Close()
	store, err := workspace.NewProviderConfig(root)
	if err != nil {
		return r, err
	}
	if op == "inspect" {
		r.Phase, err = phase(db)
		if err != nil {
			return r, err
		}
		r.Config, _, err = snapshot(store)
		return r, err
	}
	var req request
	if err = json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		return r, err
	}
	return transition(db, store, root, op, req)
}

func main() {
	r, err := run()
	if err != nil {
		msg := "offline migration failed; check the rehearsal files and toolchain"
		if errors.Is(err, conflict) || errors.Is(err, workspace.ErrProviderConfigRevisionConflict) {
			msg = "migration conflict; workspace was not overwritten"
		}
		fmt.Fprintln(os.Stderr, msg)
		os.Exit(1)
	}
	json.NewEncoder(os.Stdout).Encode(r)
}
