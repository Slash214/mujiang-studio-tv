package workspace

import (
	"reflect"
	"strings"
)

const MujiangComfyUIChannelID = "mujiang-comfyui"

// MujiangComfyUIChannel builds a fresh channel from the inner workspace config.
// A nil result means there are no enabled, supported workflows to publish.
func MujiangComfyUIChannel(config map[string]any) map[string]any {
	comfy, _ := config["comfyUI"].(map[string]any)
	baseURL, _ := comfy["baseUrl"].(string)
	if comfy["enabled"] != true || strings.TrimSpace(baseURL) == "" {
		return nil
	}
	workflows, _ := comfy["workflows"].([]any)
	var models, profiles []any
	for _, workflow := range MujiangVideoWorkflows(workflows) {
		id := workflow["workflowId"].(string)
		displayName, _ := workflow["title"].(string)
		if strings.TrimSpace(displayName) == "" {
			displayName = id
		}
		models = append(models, id)
		profiles = append(profiles, map[string]any{
			"model": id, "displayName": displayName, "capability": "video",
			"protocol": MujiangComfyUIChannelID, "authType": "none",
		})
	}
	if len(models) == 0 {
		return nil
	}
	return map[string]any{
		"id": MujiangComfyUIChannelID, "interfaceType": MujiangComfyUIChannelID,
		"name": "幕匠 ComfyUI", "enabled": true, "scope": "user", "apiFormat": "openai",
		"baseUrl": baseURL, "apiKey": "", "models": models, "modelProfiles": profiles,
	}
}

// MujiangVideoWorkflows selects the first eligible entry for each preset in saved order.
func MujiangVideoWorkflows(workflows []any) []map[string]any {
	seen := map[string]bool{}
	var selected []map[string]any
	for _, raw := range workflows {
		workflow, _ := raw.(map[string]any)
		id, _ := workflow["workflowId"].(string)
		switch id {
		case "IV2-图生视频", "T2V-文生视频", "fasth3-omni-r2v-8step", "全能 H3 · T8":
		default:
			continue
		}
		if capability := workflow["capability"]; capability != nil && capability != "" && capability != "video" {
			continue
		}
		if seen[id] {
			continue
		}
		seen[id] = true
		selected = append(selected, workflow)
	}
	return selected
}

func provisionMujiangComfyUIChannel(incoming, previous map[string]any) {
	restrictMujiangAudioToWorkflow(incoming)
	next := MujiangComfyUIChannel(incoming)
	if next == nil {
		return
	}
	prior := MujiangComfyUIChannel(previous)
	// Unrelated saves, including migration rollback, preserve channel removal.
	if reflect.DeepEqual(prior, next) {
		return
	}
	channels, ok := incoming["channels"].([]any)
	if !ok && incoming["channels"] != nil {
		return
	}
	for _, raw := range channels {
		channel, _ := raw.(map[string]any)
		if channel["id"] != MujiangComfyUIChannelID {
			continue
		}
		// Only refresh values still equal to the previous generated defaults.
		if prior != nil && channel["interfaceType"] == MujiangComfyUIChannelID {
			// Capabilities are filled from the installed plugin or supplied by the user.
			// Carry retained profiles forward when comparing generated channel defaults.
			caps := map[string]any{}
			savedProfiles, _ := channel["modelProfiles"].([]any)
			for _, raw := range savedProfiles {
				profile, _ := raw.(map[string]any)
				model, _ := profile["model"].(string)
				if value, exists := profile["capabilityConfig"]; exists {
					caps[model] = value
				}
			}
			for _, generated := range []map[string]any{prior, next} {
				for _, raw := range generated["modelProfiles"].([]any) {
					profile := raw.(map[string]any)
					if value, exists := caps[profile["model"].(string)]; exists {
						profile["capabilityConfig"] = value
					}
				}
			}
			for _, key := range []string{"baseUrl", "models", "modelProfiles"} {
				if reflect.DeepEqual(channel[key], prior[key]) {
					channel[key] = next[key]
				}
			}
		}
		return
	}
	incoming["channels"] = append(channels, next)
}

// ReadRedactedStoredModelConfig returns the saved fields and their CAS revision
// for offline migration. A backup-only snapshot needs repair before migration.
func (s *ProviderConfig) ReadRedactedStoredModelConfig() (map[string]any, int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	document, health, _, err := s.readDocumentWithBackup()
	if err != nil {
		return nil, 0, err
	}
	if health == ConfigHealthRecovered {
		return nil, 0, wrapCorruptConfigError("请先恢复模型配置主文件再迁移", nil)
	}
	redactSecrets(document.Config)
	return document.Config, document.Revision, nil
}
