package handler

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

func TestCharacterSheetPresetLoadEditAndReset(t *testing.T) {
	dir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(filepath.Join(dir, "settings.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	conn, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Workspace{ID: "local", Name: "本地工作区"}).Error; err != nil {
		t.Fatal(err)
	}
	newRouter := func() *gin.Engine {
		svc := app.NewLocal(repository.New(db), dir)
		if err := svc.EnsureDefaultPromptTemplates(); err != nil {
			t.Fatal(err)
		}
		r := gin.New()
		RegisterDesktopUserDataRoutes(r.Group("/api"), svc, svc.CanvasService(), svc.PromptService(), svc.AssetLibraryService(), svc.ResourceService(), svc.PlaybackService(), svc, svc, svc)
		return r
	}
	router := newRouter()
	call := func(method, body string) string {
		req := httptest.NewRequest(method, "/api/settings/prompt-templates/character_four_view_sheet", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		router.ServeHTTP(res, req)
		if res.Code != 200 {
			t.Fatalf("%s returned %d: %s", method, res.Code, res.Body.String())
		}
		var decoded struct{ Data struct{ Content string } }
		if err := json.Unmarshal(res.Body.Bytes(), &decoded); err != nil {
			t.Fatal(err)
		}
		return decoded.Data.Content
	}
	builtin := call("GET", "")
	for _, field := range []string{"{角色名}", "{服装}", "{标志物}", "{鞋}", "正面", "左侧面", "背面", "右侧面"} {
		if !strings.Contains(builtin, field) {
			t.Fatalf("builtin lacks %s", field)
		}
	}
	call("PATCH", `{"mode":"rewrite","content":"我的模板 {角色名}"}`)
	router = newRouter()
	if got := call("GET", ""); got != "我的模板 {角色名}" {
		t.Fatalf("saved template = %q", got)
	}
	call("DELETE", "")
	if got := call("GET", ""); got != builtin {
		t.Fatalf("default template not restored")
	}
}
