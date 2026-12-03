package app

import (
	"encoding/json"
	"infinite-canvas/backend/internal/operations"
	"os"
	"path/filepath"
	"testing"
)

func TestOwnerImportAndSubmitWithoutPage(t *testing.T) {
	svc, r, canvasID, _ := externalGenerationFixture(t)
	caller := operations.Caller{Kind: operations.CallerManual, LocalOwner: true, ClientLabel: "owner"}
	path := filepath.Join(t.TempDir(), "frame.png")
	if err := os.WriteFile(path, []byte("\x89PNG\r\n\x1a\nfixture"), 0600); err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]string{"path": path})
	req := operations.Request{Op: "resource.import", OpID: "import-1", UserID: "local", Caller: caller, Params: raw}
	first, err := r.Execute(req)
	if err != nil {
		t.Fatal(err)
	}
	id := first.Result.(map[string]any)["resourceId"].(string)
	res, err := svc.Resource("local", id)
	if err != nil || res.Kind != "image" {
		t.Fatal(res, err)
	}
	req.Caller = operations.ExternalCaller(false)
	if _, err = r.Execute(req); err == nil {
		t.Fatal("external replay")
	}
	req.Caller = caller
	req.Op = "canvas.generation.submit"
	req.OpID = "owner-confirmed"
	req.Params, _ = json.Marshal(map[string]any{"canvasId": canvasID, "confirmed": true, "nodeIds": []string{"image"}})
	result, err := r.Execute(req)
	if err != nil {
		t.Fatal(err)
	}
	if result.Result.(map[string]any)["orderId"] == nil {
		t.Fatal("missing receipt")
	}
	replay, err := r.Execute(req)
	if err != nil || !replay.Replayed {
		t.Fatal(replay, err)
	}
}
