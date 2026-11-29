package comfyui

import (
	"encoding/json"
	"errors"

	"infinite-canvas/backend/internal/workspace"
)

// The marketplace reserves beeftv-plugin-* for curated and retired partners.
const PackageID = "mujiang-comfyui"

// Options exposes only catalog metadata or the selected graph to the module process.
func Options(dir string) func(string, string) (any, error) {
	return func(method, model string) (any, error) {
		store, err := workspace.NewProviderConfig(dir)
		if err != nil {
			return nil, err
		}
		raw, err := store.ReadLocalModelConfig()
		if err != nil {
			return nil, err
		}
		var config struct {
			ComfyUI struct {
				Workflows []any `json:"workflows"`
			} `json:"comfyUI"`
		}
		if err := json.Unmarshal(raw, &config); err != nil {
			return nil, err
		}
		keys := []string{"workflowId", "title", "usageSlot", "capability"}
		if method != "models" {
			keys = append(keys, "workflowJson", "fields")
		}
		result := []map[string]any{}
		for _, item := range workspace.MujiangVideoWorkflows(config.ComfyUI.Workflows) {
			if method != "models" && item["workflowId"] != model {
				continue
			}
			row := map[string]any{}
			for _, key := range keys {
				if value, ok := item[key]; ok {
					row[key] = value
				}
			}
			result = append(result, row)
		}
		if method == "submit" && len(config.ComfyUI.Workflows) > 0 && len(result) == 0 {
			return nil, errors.New("选中的 ComfyUI 工作流已从工作区删除，请重新选择模型")
		}
		return result, nil
	}
}
