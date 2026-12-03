package operations

import (
	"encoding/json"
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestOwnerConfirmedSubmitWithoutTurn(t *testing.T) {
	db := openMandateTestDB(t)
	domain := &mandateCanvasDomain{tx: db, doc: map[string]any{"id": "c", "nodes": []any{imageNode("image", "test")}, "revision": 1}}
	ctx := &Context{OperationID: "headless", UserID: "owner", Caller: Caller{Kind: CallerManual, LocalOwner: true}, Domain: domain}
	for _, tc := range []struct{ confirmed, local bool }{{false, true}, {true, false}, {true, true}} {
		ctx.Caller.LocalOwner = tc.local
		raw, _ := json.Marshal(map[string]any{"canvasId": "c", "nodeIds": []string{"image"}, "confirmed": tc.confirmed})
		_, err := opGenerationSubmit(ctx, raw)
		if (err == nil) != (tc.confirmed && tc.local) {
			t.Fatal(tc, err)
		}
	}
	order, err := domain.LookupGenerationOrder("owner", "go-headless")
	if err != nil || order == nil || !order.IsOwnerConfirmed() {
		t.Fatalf("missing owner audit: %+v %v", order, err)
	}
	var count int64
	db.Model(&model.Task{}).Count(&count)
	if count != 1 {
		t.Fatalf("tasks: %d", count)
	}
}
