package operations_test

import (
	"encoding/json"
	"infinite-canvas/backend/internal/creativebible"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/project"
	"testing"
)

func TestCanvasProjectMembership(t *testing.T) {
	h := newHarness(t)
	db := h.service.Database()
	caller := operations.ManualCaller(false)
	call := func(op, key string, params map[string]any) map[string]any {
		t.Helper()
		r, e := h.execute(t, caller, op, key, params)
		if e != nil {
			t.Fatal(e)
		}
		return r.Result.(map[string]any)
	}
	failures := func(op, key, reason string, params map[string]any) {
		t.Helper()
		_, err := h.execute(t, caller, op, key, params)
		if err == nil || operations.AsError(err).Reason != reason {
			t.Fatalf("%s: want %s, got %v", op, reason, err)
		}
	}
	create := map[string]any{"title": "折页", "canvasId": "portrait", "aspectRatio": "9:16"}
	res := call("canvas.create", "make", create)
	pid := res["projectId"].(string)
	var p model.Project
	if err := db.First(&p, "id = ?", pid).Error; err != nil || p.Name != "折页" || p.AspectRatio != "9:16" {
		t.Fatalf("project: %+v %v", p, err)
	}
	if replay := call("canvas.create", "make", create); replay["projectId"] != pid {
		t.Fatal(replay)
	}
	duplicate := call("canvas.create", "same-title", map[string]any{"title": "折页"})
	var duplicateProject model.Project
	if err := db.First(&duplicateProject, "id = ?", duplicate["projectId"]).Error; err != nil || duplicateProject.ID == pid || duplicateProject.Name != "折页 (2)" {
		t.Fatalf("same-titled canvases require independent projects: %+v %v", duplicateProject, err)
	}
	res = call("canvas.create", "second", map[string]any{"title": "第二集", "projectId": pid})
	if res["projectId"] != pid {
		t.Fatal(res)
	}
	failures("canvas.create", "ratio", "invalid_params", map[string]any{"aspectRatio": "1:1"})
	foreign := model.Project{ID: "other-project", UserID: "other-user", Name: "其他项目", Revision: 1}
	if err := db.Create(&foreign).Error; err != nil {
		t.Fatal(err)
	}
	failures("canvas.create", "foreign-project", "not_found", map[string]any{"title": "无权限", "projectId": foreign.ID})
	var count int64
	if err := db.Model(&p).Where("name = ?", "折页").Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("same-name projects %d %v", count, err)
	}

	card, err := h.service.ProjectService().CreateProjectCharacter(h.userID, pid, project.CreateProjectCharacterRequest{Name: "林夕"})
	if err != nil {
		t.Fatal(err)
	}
	old := model.CanvasProject{ID: "legacy", UserID: h.userID, Title: "旧画布", Revision: 3, PayloadJSON: `{"nodes":[{"id":"card","title":"林夕","metadata":{"workflowKind":"character","characterAssetId":"` + card.Asset.ID + `"}}],"connections":[]}`}
	if err = db.Create(&old).Error; err != nil {
		t.Fatal(err)
	}
	chars := []creativebible.CharacterEntry{{ID: "c1", Name: "林夕"}, {ID: "c2", Name: "白羽", Appearance: "白发"}}
	_, err = creativebible.Save(db, h.userID, "canvas", old.ID, creativebible.UpdateInput{Characters: &chars})
	if err != nil {
		t.Fatal(err)
	}
	failures("canvas.project.attach", "foreign", "not_found", map[string]any{"canvasId": old.ID, "expectedRevision": 3, "projectId": foreign.ID})
	failures("canvas.project.attach", "stale", "canvas_revision_conflict", map[string]any{"canvasId": old.ID, "expectedRevision": 2, "newProjectName": "新项目"})
	failures("canvas.project.attach", "both", "invalid_params", map[string]any{"canvasId": old.ID, "expectedRevision": 3, "newProjectName": "新项目", "projectId": pid})
	params := map[string]any{"canvasId": old.ID, "expectedRevision": 3, "newProjectName": "新项目"}
	attached := call("canvas.project.attach", "attach", params)
	target := attached["projectId"].(string)
	if attached["revision"] != float64(4) || call("canvas.project.attach", "attach", params)["projectId"] != target {
		t.Fatal(attached)
	}
	bible, err := creativebible.Get(db, h.userID, "project", target)
	if err != nil || len(bible.Characters) != 2 || bible.Characters[0].CharacterAssetID != card.Asset.ID || bible.Characters[1].CharacterAssetID == "" {
		t.Fatalf("mapped bible %+v %v", bible, err)
	}
	for _, c := range bible.Characters {
		if _, err = h.service.ProjectService().ProjectCharacter(h.userID, target, c.CharacterAssetID); err != nil {
			t.Fatal(err)
		}
	}
	edited := []map[string]any{{"id": "c2", "name": "白羽改名"}}
	call("project.bible.update", "edit", map[string]any{"canvasId": old.ID, "expectedRevision": bible.Revision, "characters": edited})
	after, err := creativebible.Get(db, h.userID, "project", target)
	if err != nil || after.Characters[0].CharacterAssetID != bible.Characters[1].CharacterAssetID {
		t.Fatalf("lost character identity %+v %v", after, err)
	}
	failures("canvas.project.attach", "move", "canvas_project_conflict", map[string]any{"canvasId": old.ID, "expectedRevision": 4, "projectId": pid})
}

func TestCanvasProjectAttachRollsBackNewProjectOnBadCharacter(t *testing.T) {
	h := newHarness(t)
	db := h.service.Database()
	old := model.CanvasProject{ID: "legacy", UserID: h.userID, Title: "旧作", Revision: 1, PayloadJSON: `{"nodes":[]}`}
	if err := db.Create(&old).Error; err != nil {
		t.Fatal(err)
	}
	chars := []creativebible.CharacterEntry{{ID: "a", Name: "A", CharacterAssetID: "missing"}}
	if _, err := creativebible.Save(db, h.userID, "canvas", old.ID, creativebible.UpdateInput{Characters: &chars}); err != nil {
		t.Fatal(err)
	}
	_, err := h.execute(t, operations.ManualCaller(false), "canvas.project.attach", "rollback", map[string]any{"canvasId": old.ID, "expectedRevision": 1, "newProjectName": "回滚"})
	if err == nil || operations.AsError(err).Reason != "not_found" {
		t.Fatalf("expected missing asset: %v", err)
	}
	var n int64
	if err = db.Model(&model.Project{}).Where("name = ?", "回滚").Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("orphan projects %d %v", n, err)
	}
	if err = db.First(&old, "id = ?", old.ID).Error; err != nil || old.ProjectID != "" || old.Revision != 1 {
		t.Fatalf("changed original %+v %v", old, err)
	}
}

func TestCanvasMembershipSurvivesLegacyFullSave(t *testing.T) {
	h := newHarness(t)
	caller := operations.ManualCaller(false)
	created, err := h.execute(t, caller, "canvas.create", "membership-create", map[string]any{"canvasId": "membership-save", "title": "旧编辑器兼容"})
	if err != nil {
		t.Fatal(err)
	}
	result := created.Result.(map[string]any)
	pid, ok := result["projectId"].(string)
	if !ok || pid == "" {
		t.Fatalf("missing project ID: %v", result)
	}
	params := map[string]any{"canvasId": "membership-save", "expectedRevision": result["revision"], "document": map[string]any{"title": "已保存", "nodes": []any{}, "connections": []any{}}}
	if _, err = h.execute(t, caller, "canvas.document.commit", "legacy-save", params); err != nil {
		t.Fatal(err)
	}
	payload, err := h.service.UserCanvasProject(h.userID, "membership-save")
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err = json.Unmarshal(payload, &doc); err != nil {
		t.Fatal(err)
	}
	if doc["projectId"] != pid || doc["title"] != "已保存" {
		t.Fatalf("membership lost after legacy save: %v", doc)
	}
	doc["projectId"] = "different-project"
	changed, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = h.service.UpsertUserCanvasProject(h.userID, changed); err == nil {
		t.Fatal("full save must not reassign the project")
	}
}
