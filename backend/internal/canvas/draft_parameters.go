package canvas

import (
	"net/http"
	"slices"

	"infinite-canvas/backend/internal/kernel"
)

type DraftPosition struct {
	X *float64 `json:"x"`
	Y *float64 `json:"y"`
}

type NodeGenerationDraft struct {
	Model          string  `json:"model"`
	Size           string  `json:"size"`
	Prompt         *string `json:"prompt"`
	GenerationType string  `json:"generationType"`
	Quality        string  `json:"quality"`
	Count          *int    `json:"count"`
}

func (d NodeGenerationDraft) apply(metadata map[string]any) error {
	if d.GenerationType != "" && d.GenerationType != "edit" && d.GenerationType != "generation" {
		return kernel.NewAppError(http.StatusBadRequest, "无效的 generationType")
	}
	for key, value := range map[string]string{"model": d.Model, "size": d.Size, "generationType": d.GenerationType, "quality": d.Quality} {
		if value != "" {
			metadata[key] = value
		}
	}
	if d.Count != nil {
		if *d.Count < 1 {
			return kernel.NewAppError(http.StatusBadRequest, "count 必须为正数")
		}
		metadata["count"] = *d.Count
	}
	return nil
}

var RowAssetRoles = []string{"character", "environment", "prop", "weapon", "wardrobe", "style", "motion", "audio"}

type RowAssetBinding struct {
	NodeID   string `json:"nodeId"`
	Role     string `json:"role"`
	Priority *int   `json:"priority,omitempty"`
}

func setRowAssetBindings(doc, row map[string]any, bindings []RowAssetBinding) error {
	seen := make(map[string]bool, len(bindings))
	for i, binding := range bindings {
		node := findCanvasNode(doc, binding.NodeID)
		if node == nil {
			return kernel.NewAppError(http.StatusNotFound, "绑定资产不在当前画布: "+binding.NodeID)
		}
		if seen[binding.NodeID] || !slices.Contains(RowAssetRoles, binding.Role) {
			return kernel.NewAppError(http.StatusBadRequest, "资产重复或绑定角色无效")
		}
		if binding.Priority != nil && (*binding.Priority < 0 || *binding.Priority > 100) {
			return kernel.NewAppError(http.StatusBadRequest, "绑定优先级范围为 0 至 100")
		}
		if binding.Priority == nil {
			priority := 60
			switch binding.Role {
			case "character":
				priority = 100
			case "environment":
				priority = 90
			case "prop", "weapon", "wardrobe":
				priority = 80
			case "motion", "audio":
				priority = 70
			}
			bindings[i].Priority = &priority
		}
		seen[binding.NodeID] = true
	}
	row["assetBindings"] = bindings
	return nil
}
