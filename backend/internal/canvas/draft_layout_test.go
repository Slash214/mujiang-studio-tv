package canvas

import "testing"

func TestDraftPositionAndPortraitOnCreation(t *testing.T) {
	x, y := 100., 160.
	doc := map[string]any{"nodes": []any{}, "connections": []any{}}
	drafts := []NodeDraft{
		{Title: "竖图", Type: "image", Metadata: NodeGenerationDraft{Size: "1440x2560"}, Position: &DraftPosition{X: &x, Y: &y}},
		{Title: "竖视频", Type: "video", Metadata: NodeGenerationDraft{Size: "9:16"}, Position: &DraftPosition{X: &x, Y: &y}},
	}
	if _, err := createCanvasNodes(doc, drafts); err != nil {
		t.Fatal(err)
	}
	nodes := canvasDocNodes(doc)
	a, b := nodes[0].(map[string]any), nodes[1].(map[string]any)
	ax, ay := seedreamNodePosition(a)
	bx, by := seedreamNodePosition(b)
	aw, ah := seedreamNumber(a, "width", 0), seedreamNumber(a, "height", 0)
	bw, bh := seedreamNumber(b, "width", 0), seedreamNumber(b, "height", 0)
	if ax != x || ay != y || aw >= ah || bw >= bh || (ax+aw > bx && bx+bw > ax && ay+ah > by && by+bh > ay) {
		t.Fatalf("invalid positions/sizes %v %v", a, b)
	}
}
