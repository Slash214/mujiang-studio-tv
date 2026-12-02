package canvas

import "math"

// Retain a free coordinate. If occupied, choose the shortest axis-aligned move
// that clears every card, including nodes created earlier in this batch.
func availableDraftPosition(nodes []any, x, y, width, height float64) (float64, float64) {
	type rect struct{ x, y, w, h float64 }
	blocks := make([]rect, 0, len(nodes))
	for _, raw := range nodes {
		n, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		p, _ := n["position"].(map[string]any)
		bx, _ := p["x"].(float64)
		by, _ := p["y"].(float64)
		w, h := seedreamNumber(n, "width", 0), seedreamNumber(n, "height", 0)
		if desc, ok := canvasCapabilityRegistry.Resolve(canvasNodeType(n)); ok {
			if w <= 0 {
				w = desc.DefaultWidth
			}
			if h <= 0 {
				h = desc.DefaultHeight
			}
		}
		if w <= 0 {
			w = 320
		}
		if h <= 0 {
			h = 220
		}
		blocks = append(blocks, rect{bx, by, w, h})
	}
	bestX, bestY, distance := x, y, math.Inf(1)
	for _, direction := range []string{"right", "down", "left", "up"} {
		cx, cy := x, y
		for {
			startX, startY := cx, cy
			for _, b := range blocks {
				if cx+width <= b.x || cx >= b.x+b.w || cy+height <= b.y || cy >= b.y+b.h {
					continue
				}
				switch direction {
				case "right":
					cx = b.x + b.w + nodePlacementGap
				case "down":
					cy = b.y + b.h + nodePlacementGap
				case "left":
					cx = b.x - width - nodePlacementGap
				case "up":
					cy = b.y - height - nodePlacementGap
				}
			}
			if cx == startX && cy == startY {
				break
			}
		}
		d := math.Abs(cx-x) + math.Abs(cy-y)
		if d == 0 {
			return x, y
		}
		if d < distance {
			bestX, bestY, distance = cx, cy, d
		}
	}
	return bestX, bestY
}
