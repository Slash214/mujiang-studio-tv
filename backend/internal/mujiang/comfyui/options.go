package comfyui

import (
	"encoding/json"
	"errors"

	"infinite-canvas/backend/internal/workspace"
)

// The marketplace reserves beeftv-plugin-* for curated and retired partners.
const PackageID = "mujiang-comfyui"

type workflow struct {
	ID         string          `json:"workflowId"`
	Title      string          `json:"title"`
	Capability string          `json:"capability"`
	UsageSlot  string          `json:"usageSlot"`
	Graph      json.RawMessage `json:"workflowJson,omitempty"`
	Fields     json.RawMessage `json:"fields,omitempty"`
}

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
				Workflows []workflow `json:"workflows"`
			} `json:"comfyUI"`
		}
		if err := json.Unmarshal(raw, &config); err != nil {
			return nil, err
		}
		result := []workflow{}
		for _, item := range config.ComfyUI.Workflows {
			if method == "models" {
				item.Graph, item.Fields = nil, nil
			} else if model != item.ID {
				continue
			}
			result = append(result, item)
		}
		if method == "submit" && len(config.ComfyUI.Workflows) > 0 && len(result) == 0 {
			return nil, errors.New("选中的 ComfyUI 工作流已从工作区删除，请重新选择模型")
		}
		return result, nil
	}
}
