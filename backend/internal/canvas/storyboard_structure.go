package canvas

import (
	"encoding/json"
	"infinite-canvas/backend/internal/kernel"
	"math"
	"net/http"
	"strings"
)

type StoryboardSubShot struct {
	ID             string                 `json:"id"`
	StartSec       *float64               `json:"startSec"`
	ShotSize       *string                `json:"shotSize"`
	Camera         *string                `json:"camera"`
	Action         *string                `json:"action"`
	AngleRefNodeID string                 `json:"angleRefNodeId,omitempty"`
	Refs           []StoryboardSubShotRef `json:"refs,omitempty"`
}
type StoryboardSubShotRef struct {
	NodeID string `json:"nodeId"`
	Role   string `json:"role"`
}
type StoryboardContinuity struct {
	Start *string `json:"start"`
	End   *string `json:"end"`
}

func validateStoryboardStructure(doc, row map[string]any, draft StoryboardRowDraft) error {
	fail := func(message string) error { return kernel.NewAppError(http.StatusBadRequest, message) }
	if draft.Continuity != nil && (draft.Continuity.Start == nil || draft.Continuity.End == nil) {
		return fail("continuity 必须包含 start 和 end，空字符串表示待填")
	}
	shots := draft.SubShots
	duration, ok := row["durationSeconds"].(float64)
	if !ok {
		duration = defaultStoryboardShotSeconds
	}
	if draft.DurationSeconds != nil {
		duration = *draft.DurationSeconds
		// A duration-only edit must not move an existing cut beyond the new end.
		if previous := row["subShots"]; shots == nil && previous != nil {
			data, err := json.Marshal(previous)
			var existing []StoryboardSubShot
			if err != nil || json.Unmarshal(data, &existing) != nil {
				return fail("现有子镜头格式无效")
			}
			shots = &existing
		}
	}
	if shots == nil {
		return nil
	}
	seen := map[string]bool{}
	previous := -1.0
	for i, shot := range *shots {
		if strings.TrimSpace(shot.ID) == "" || seen[shot.ID] {
			return fail("子镜头 ID 不能为空或重复")
		}
		seen[shot.ID] = true
		if shot.StartSec == nil || math.IsNaN(*shot.StartSec) || math.IsInf(*shot.StartSec, 0) || (i == 0 && *shot.StartSec != 0) || *shot.StartSec <= previous || *shot.StartSec >= duration {
			return fail("第一刀必须从 0 秒开始，后续切点必须递增且小于本行时长")
		}
		previous = *shot.StartSec
		if shot.ShotSize == nil || shot.Camera == nil || shot.Action == nil {
			return fail("子镜头需要 shotSize、camera、action，待填字段可用空字符串")
		}
		if shot.AngleRefNodeID != "" && canvasNodeType(findCanvasNode(doc, shot.AngleRefNodeID)) != "image" {
			return fail("子镜头角度图必须是当前画布的图片")
		}
		for _, ref := range shot.Refs {
			switch ref.Role {
			case "character", "environment", "wardrobe", "prop", "weapon", "style", "motion", "audio":
			default:
				return fail("子镜头参考角色无效")
			}
			switch canvasNodeType(findCanvasNode(doc, ref.NodeID)) {
			case "image", "video", "audio":
			default:
				return fail("子镜头参考节点必须是当前画布的媒体")
			}
		}
	}
	return nil
}
