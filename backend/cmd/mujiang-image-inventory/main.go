// Read the offline image inventory through the resource repository.
// The caller holds the SQLite transaction and validates the paths before launch.
package main

import (
	"encoding/json"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	"infinite-canvas/backend/internal/repository"
)

type entry struct {
	ID, Owner, Key, Mime string
	Size                 int64
}

func inventory() error {
	root, err := os.Getwd()
	if err != nil {
		return err
	}
	if filepath.Base(root) != "backend" {
		return fmt.Errorf("run inside backend via rebind-local-images.py")
	}
	path := filepath.Join(filepath.Dir(root), ".local", "migration-rehearsal-images-fix", "open_ai_canvas.db")
	real, err := filepath.EvalSymlinks(path)
	if err != nil || !strings.EqualFold(real, path) {
		return fmt.Errorf("invalid rehearsal database path")
	}
	uri := url.URL{Scheme: "file", Path: "/" + strings.TrimPrefix(filepath.ToSlash(path), "/"), RawQuery: "mode=ro&_query_only=1"}
	db, err := gorm.Open(sqlite.Open(uri.String()), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		return err
	}
	conn, err := db.DB()
	if err != nil {
		return err
	}
	defer conn.Close()
	type identity struct{ ID, UserID string }
	var ids []identity
	scope := db.Table("resources").Where("kind = ? AND provider = ? AND status = ?", "image", "local", "ready")
	if err := scope.Select("id,user_id").Order("user_id,id").Find(&ids).Error; err != nil {
		return err
	}
	items := []entry{}
	repo := repository.New(db.Select("id,user_id,object_key,mime_type,size").Session(&gorm.Session{}))
	for _, id := range ids {
		r, err := repo.ResourceForUser(id.UserID, id.ID)
		if err != nil {
			return err
		}
		items = append(items, entry{r.ID, r.UserID, r.ObjectKey, r.MimeType, r.Size})
	}
	return json.NewEncoder(os.Stdout).Encode(items)
}

func main() {
	if err := inventory(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
