package agentops_test

import (
	"infinite-canvas/backend/internal/app"
	"reflect"
	"strconv"
	"testing"
)

func TestAgentStoryboardCutAndContinuityWrites(t *testing.T) {
	h := newHarness(t)
	doc := h.canvas(t)
	node := doc["nodes"].([]any)[0].(map[string]any)
	node["type"] = "script"
	node["metadata"] = map[string]any{"storyboard": map[string]any{"rows": []any{}}}
	doc["nodes"] = append(doc["nodes"].([]any), map[string]any{"id": "angle", "type": "image", "position": map[string]any{"x": 10, "y": 50}})
	if _, err := h.service.UpsertUserCanvasProject(h.userID, mustRaw(t, doc)); err != nil {
		t.Fatal(err)
	}
	const turn = "3262abcd"
	if _, err := h.service.BeginAssistantTurn(h.userID, h.canvasID, turn, app.AssistantTurnInput{}); err != nil {
		t.Fatal(err)
	}
	cuts := []any{
		map[string]any{"id": "wide", "startSec": 0.0, "shotSize": "全景", "camera": "固定", "action": "望向窗外", "angleRefNodeId": "angle", "refs": []any{map[string]any{"nodeId": "angle", "role": "environment"}}},
		map[string]any{"id": "near", "startSec": 3.25, "shotSize": "近景", "camera": "", "action": "回头"},
	}
	states := map[string]any{"start": "窗边站立", "end": "回头"}
	write := func(op, field, key string, value any) error {
		_, err := accessWrite(t, h, turn, "canvas", op, key, map[string]any{"canvasId": h.canvasID, "nodeId": "n1", "expectedRevision": h.canvas(t)["revision"], field: []any{value}})
		return err
	}
	if err := write("canvas.script.rows.append", "rows", "append", map[string]any{"subShots": cuts, "continuity": states}); err != nil {
		t.Fatal(err)
	}
	row := func() map[string]any {
		return h.canvas(t)["nodes"].([]any)[0].(map[string]any)["metadata"].(map[string]any)["storyboard"].(map[string]any)["rows"].([]any)[0].(map[string]any)
	}
	saved := row()
	if !reflect.DeepEqual(saved["subShots"], cuts) || !reflect.DeepEqual(saved["continuity"], states) {
		t.Fatalf("saved row differs: %#v", saved)
	}
	patch := func(key, field string, value any) error {
		return write("canvas.script.row.update", "patches", key, map[string]any{"rowId": saved["id"], field: value})
	}
	if err := patch("too-short", "durationSeconds", 3.0); err == nil {
		t.Fatal("accepted cut outside revised duration")
	}
	if err := patch("bad-reference", "subShots", []any{map[string]any{"id": "a", "startSec": 0, "shotSize": "", "camera": "", "action": "", "angleRefNodeId": "elsewhere"}}); err == nil {
		t.Fatal("accepted unknown angle")
	}
	if err := patch("bad-field", "subShots", []any{map[string]any{"id": "a", "startSec": 0, "shotSize": "", "camera": "", "action": "", "unlisted": true}}); err == nil {
		t.Fatal("accepted unknown nested field")
	}
	for _, tc := range []struct {
		key   string
		times []float64
	}{
		{"missing-first-zero", []float64{1}}, {"same-time", []float64{0, 0}}, {"out-of-order", []float64{0, 3, 2}}, {"at-end", []float64{0, 6}},
	} {
		shots := make([]map[string]any, 0, len(tc.times))
		for i, sec := range tc.times {
			shots = append(shots, map[string]any{"id": strconv.Itoa(i), "startSec": sec, "shotSize": "", "camera": "", "action": ""})
		}
		if err := patch(tc.key, "subShots", shots); err == nil {
			t.Fatal("accepted " + tc.key)
		}
	}
	if err := patch("partial-state", "continuity", map[string]any{"end": "only"}); err == nil {
		t.Fatal("accepted incomplete state")
	}
	if !reflect.DeepEqual(saved, row()) {
		t.Fatal("invalid updates changed row")
	}
	revised := map[string]any{"start": "门边", "end": ""}
	if err := patch("set-states", "continuity", revised); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(row()["subShots"], cuts) {
		t.Fatal("continuity patch changed cuts")
	}
	if err := patch("clear", "subShots", []any{}); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(row()["subShots"], []any{}) || !reflect.DeepEqual(row()["continuity"], revised) {
		t.Fatal("clear did not preserve states")
	}
}
