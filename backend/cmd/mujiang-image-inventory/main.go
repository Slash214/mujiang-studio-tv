// Offline repository companion for scripts/mujiang/rebind-local-images.py.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/runtimeinfo"
)

type entry struct {
	ID, Owner, Key, Mime, CreatedAt string
	Size                            int64
	Width, Height                   int
}

const workspaceRule = "请选择仓库 .local 下的工作区子目录；不能使用 .local 本身、正式目录 .local/project-workbench-debug、默认数据目录及其子目录"

var productionTarget string

func copyDirectory() (string, error) {
	root, err := os.Getwd()
	if err != nil {
		return "", err
	}
	if productionTarget != "" {
		registered := filepath.Join(filepath.Dir(root), ".local", "project-workbench-debug")
		target, err := filepath.Abs(productionTarget)
		rel, relErr := filepath.Rel(registered, target)
		if filepath.Base(root) != "backend" || !filepath.IsAbs(productionTarget) || err != nil || relErr != nil || rel != "." {
			return "", fmt.Errorf("--production-target 必须指向登记的正式工作区绝对路径")
		}
		return registered, nil
	}
	if filepath.Base(root) != "backend" || len(os.Args) < 2 || !filepath.IsLocal(os.Args[1]) || filepath.Clean(os.Args[1]) == "." {
		return "", fmt.Errorf("%s", workspaceRule)
	}
	local := filepath.Join(filepath.Dir(root), ".local")
	dir := filepath.Join(local, os.Args[1])
	desktop, err := runtimeinfo.DefaultDataDir()
	if err != nil {
		return "", err
	}
	for _, protected := range []string{filepath.Join(local, "project-workbench-debug"), filepath.Join(root, "data"), desktop} {
		protected, err = filepath.Abs(protected)
		if err != nil {
			return "", err
		}
		rel, err := filepath.Rel(protected, dir)
		if err == nil && filepath.IsLocal(rel) {
			return "", fmt.Errorf("%s", workspaceRule)
		}
		// Also recognize configured locations reached through junctions or alternate names.
		if info, err := os.Stat(protected); err == nil {
			for parent := dir; ; parent = filepath.Dir(parent) {
				if current, err := os.Stat(parent); err == nil && os.SameFile(info, current) {
					return "", fmt.Errorf("%s", workspaceRule)
				}
				if filepath.Dir(parent) == parent {
					break
				}
			}
		}
	}
	return dir, nil
}

func openCopy(write bool) (*gorm.DB, error) {
	dir, err := copyDirectory()
	if err != nil {
		return nil, err
	}
	path := filepath.Join(dir, "open_ai_canvas.db")
	for _, suffix := range []string{"", "-journal", "-wal", "-shm"} {
		f, err := openRegular(path + suffix)
		if suffix != "" && os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, err
		}
		f.Close()
	}
	uri := url.URL{Scheme: "file", Path: "/" + strings.TrimPrefix(filepath.ToSlash(path), "/"), RawQuery: "mode=ro&_query_only=1"}
	if write {
		uri.RawQuery = "mode=rw&_txlock=immediate&_foreign_keys=on&_busy_timeout=0"
	}
	return gorm.Open(sqlite.Open(uri.String()), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
}

func openRegular(name string) (*os.File, error) {
	abs, err := filepath.Abs(name)
	if err != nil {
		return nil, err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return nil, err
	}
	if real != abs {
		return nil, fmt.Errorf("linked rehearsal path")
	}
	info, err := os.Lstat(abs)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fmt.Errorf("invalid rehearsal file")
	}
	f, err := os.Open(abs)
	if err != nil {
		return nil, err
	}
	opened, err := f.Stat()
	if err != nil || !os.SameFile(info, opened) || !singleLink(f) {
		f.Close()
		return nil, fmt.Errorf("linked rehearsal file")
	}
	return f, nil
}

func inventory(db *gorm.DB) error {
	type identity struct{ ID, UserID string }
	var ids []identity
	scope := db.Table("resources").Where("kind = ? AND provider = ? AND status = ?", "image", "local", "ready")
	if err := scope.Select("id,user_id").Order("user_id,id").Find(&ids).Error; err != nil {
		return err
	}
	items := []entry{}
	repo := repository.New(db.Select("id,user_id,object_key,mime_type,size,width,height,created_at").Session(&gorm.Session{}))
	for _, id := range ids {
		r, err := repo.ResourceForUser(id.UserID, id.ID)
		if err != nil {
			return err
		}
		e := entry{ID: r.ID, Owner: r.UserID, Key: r.ObjectKey, Mime: r.MimeType, Size: r.Size, Width: r.Width, Height: r.Height}
		if !r.CreatedAt.IsZero() {
			e.CreatedAt = r.CreatedAt.UTC().Format("2006-01-02T15:04:05.000000000Z")
		}
		items = append(items, e)
	}
	return json.NewEncoder(os.Stdout).Encode(items)
}

type registration struct {
	ID, Owner, Key, Mime, SHA256 string
	Size                         int64
	Width, Height                int
	Copy                         bool
}

type edit struct {
	Index                  int
	Resource, Key, Content string
}

type canvas struct {
	Before, After []json.RawMessage
	Edits         []edit
}

type request struct {
	Undo      bool
	CreatedAt time.Time
	Rows      []registration
	Canvases  map[string]canvas
}

func applyRows(tx *gorm.DB, req request) error {
	repo := repository.New(tx)
	for _, r := range req.Rows {
		if !regexp.MustCompile(`^[0-9a-f]{32}$`).MatchString(r.ID) || !regexp.MustCompile(`^[A-Za-z0-9_-]+$`).MatchString(r.Owner) ||
			path.Clean(r.Key) != r.Key || strings.ContainsAny(r.Key, "\\:") || !strings.HasPrefix(r.Key, "users/"+r.Owner+"/image/") {
			return fmt.Errorf("invalid object identity")
		}
		if req.Undo {
			var count int64
			if r.Copy {
				err := tx.Model(&model.Resource{}).Where("id <> ? AND (object_key=? OR playback_object_key=?)", r.ID, r.Key, r.Key).Count(&count).Error
				if err != nil || count != 0 {
					return fmt.Errorf("imported object is shared")
				}
			}
			err := tx.Model(&model.Resource{}).Where("id=? AND user_id=? AND object_key=? AND kind='image' AND provider='local' AND status='ready' AND size=? AND mime_type=? AND width=? AND height=? AND created_at=? AND updated_at=?",
				r.ID, r.Owner, r.Key, r.Size, r.Mime, r.Width, r.Height, req.CreatedAt, req.CreatedAt).Count(&count).Error
			if err != nil || count != 1 {
				return fmt.Errorf("created resource changed")
			}
			refs, err := repo.ResourceReferenceSnapshot(r.Owner, "", []string{r.ID})
			if err != nil {
				return err
			}
			if len(refs.Direct)+len(refs.Documents) > 0 {
				return fmt.Errorf("created resource has subsequent references")
			}
			if err := repo.DeleteResource(r.Owner, r.ID); err != nil {
				return err
			}
			continue
		}
		dir := filepath.Join("..", ".local", os.Args[1])
		if productionTarget != "" {
			// openCopy already checked this exact path before starting the transaction.
			dir = filepath.Clean(productionTarget)
		}
		obj := filepath.Join(dir, "resources", filepath.FromSlash(r.Key))
		f, err := openRegular(obj)
		if err != nil {
			return err
		}
		h := sha256.New()
		n, err := io.Copy(h, f)
		f.Close()
		if err != nil || n != r.Size || fmt.Sprintf("%x", h.Sum(nil)) != r.SHA256 {
			return fmt.Errorf("object changed")
		}
		var count int64
		if err := tx.Model(&model.Resource{}).Where("id=? OR object_key=?", r.ID, r.Key).Count(&count).Error; err != nil || count != 0 {
			return fmt.Errorf("resource identity occupied")
		}
		if err := repo.CreateResource(&model.Resource{ID: r.ID, UserID: r.Owner, ObjectKey: r.Key, Kind: "image", Status: model.ResourceStatusReady, Provider: "local", MimeType: r.Mime, Size: r.Size, Width: r.Width, Height: r.Height, CreatedAt: req.CreatedAt, UpdatedAt: req.CreatedAt}); err != nil {
			return err
		}
	}
	return nil
}

func mutate(tx *gorm.DB) error {
	// The caller checks data_version on its still-open planning connection once
	// this immediate transaction owns the writer lock.
	fmt.Println("locked")
	var req request
	if err := json.NewDecoder(os.Stdin).Decode(&req); err != nil {
		return err
	}
	if !req.Undo {
		if err := applyRows(tx, req); err != nil {
			return err
		}
	}
	for id, c := range req.Canvases {
		from, to := c.Before, c.After
		if req.Undo {
			from, to = to, from
		}
		if len(from) != 2 || len(to) != 2 {
			return fmt.Errorf("invalid receipt")
		}
		var oldRev, newRev int64
		var oldHash, newHash string
		if json.Unmarshal(from[0], &oldRev) != nil || json.Unmarshal(to[0], &newRev) != nil || json.Unmarshal(from[1], &oldHash) != nil || json.Unmarshal(to[1], &newHash) != nil {
			return fmt.Errorf("invalid receipt stamp")
		}
		var raw string
		if err := tx.Raw("SELECT payload_json FROM canvas_projects WHERE id=? AND revision=?", id, oldRev).Row().Scan(&raw); err != nil {
			return err
		}
		if fmt.Sprintf("%x", sha256.Sum256([]byte(raw))) != oldHash {
			return fmt.Errorf("canvas changed")
		}
		for _, e := range c.Edits {
			p := fmt.Sprintf("$.nodes[%d].metadata.", e.Index)
			key, content := "resource:"+e.Resource, "/api/resources/"+e.Resource+"/file"
			if req.Undo {
				key, content = e.Key, e.Content
			}
			if err := tx.Exec("UPDATE canvas_projects SET payload_json=json_replace(payload_json,?,?,?,?) WHERE id=?", p+"storageKey", key, p+"content", content, id).Error; err != nil {
				return err
			}
		}
		if err := tx.Exec("UPDATE canvas_projects SET revision=? WHERE id=?", newRev, id).Error; err != nil {
			return err
		}
		if err := tx.Raw("SELECT payload_json FROM canvas_projects WHERE id=?", id).Row().Scan(&raw); err != nil {
			return err
		}
		if fmt.Sprintf("%x", sha256.Sum256([]byte(raw))) != newHash {
			return fmt.Errorf("canvas result mismatch")
		}
	}
	if req.Undo {
		return applyRows(tx, req)
	}
	return nil
}

func run() error {
	if len(os.Args) == 3 && os.Args[2] == "validate" {
		_, err := copyDirectory()
		return err
	}
	write := len(os.Args) == 3 && os.Args[2] == "mutate"
	db, err := openCopy(write)
	if err != nil {
		return err
	}
	conn, err := db.DB()
	if err != nil {
		return err
	}
	defer conn.Close()
	if write {
		return db.Transaction(mutate)
	}
	return inventory(db)
}

func main() {
	if len(os.Args) >= 2 && os.Args[1] == "--production-target" {
		if len(os.Args) < 3 || os.Args[2] == "" {
			fmt.Fprintln(os.Stderr, "--production-target 需要正式工作区绝对路径")
			os.Exit(1)
		}
		productionTarget = os.Args[2]
		os.Args = append(os.Args[:1], os.Args[2:]...)
	}
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
