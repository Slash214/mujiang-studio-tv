package workspace

import (
	"reflect"
	"slices"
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
	for _, workflow := range MujiangWorkflows(workflows) {
		id := workflow["workflowId"].(string)
		displayName, _ := workflow["title"].(string)
		if strings.TrimSpace(displayName) == "" {
			displayName = id
		}
		models = append(models, id)
		profile := map[string]any{
			"model": id, "displayName": displayName, "capability": mujiangWorkflowCapability(id),
			"protocol": MujiangComfyUIChannelID, "authType": "none",
		}
		if profile["capability"] == "image" {
			profile["capabilityConfig"] = MujiangImageCapability(id)
		}
		profiles = append(profiles, profile)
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

func MujiangImageCapability(id string) map[string]any {
	sizes := []any{"2560x1440", "1440x2560", "2688x1536"}
	if id == "moss-image-t2i-bbox" {
		sizes = append(sizes, "1920x1088", "1088x1920", "1664x928", "928x1664", "1024x1024")
	}
	maxImages := 0
	if id == "h3-image-edit" {
		maxImages = 6
	}
	return map[string]any{"version": 1, "image": map[string]any{
		"references":            map[string]any{"maxImages": maxImages, "maxImageBytes": 30 * 1024 * 1024, "promptMaxChars": 32000, "maskSupported": false},
		"size":                  map[string]any{"parameter": "size", "values": sizes, "default": sizes[0], "allowCustom": false},
		"quality":               map[string]any{"supported": false, "values": []any{}, "default": "auto"},
		"transparentBackground": map[string]any{"supported": false, "default": false},
		"responseFormat":        map[string]any{"supported": false}, "outputFormat": map[string]any{"supported": false},
		"maxOutputs": 1, "fixedOutputs": 1,
	}}
}

func mujiangWorkflowCapability(id string) string {
	switch id {
	case "IV2-图生视频", "FL2V-首尾帧生视频", "T2V-文生视频", "fasth3-omni-r2v-8step", "全能 H3 · T8":
		return "video"
	case "h3-image-t2i", "h3-image-edit", "moss-image-t2i-bbox":
		return "image"
	}
	return ""
}

// MujiangWorkflows selects the first eligible entry for each preset in saved order.
func MujiangWorkflows(workflows []any) []map[string]any {
	seen := map[string]bool{}
	var selected []map[string]any
	for _, raw := range workflows {
		workflow, _ := raw.(map[string]any)
		id, _ := workflow["workflowId"].(string)
		expected := mujiangWorkflowCapability(id)
		if expected == "" {
			continue
		}
		if kind := workflow["capability"]; kind != nil && kind != "" && kind != expected {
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
		// The settings UI enriches generated profiles. A newly enabled preset
		// must still be published when an older profile has custom settings.
		if channel["interfaceType"] == MujiangComfyUIChannelID {
			previousModels, _ := prior["models"].([]any)
			models, _ := channel["models"].([]any)
			profiles, _ := channel["modelProfiles"].([]any)
			for _, rawProfile := range next["modelProfiles"].([]any) {
				profile := rawProfile.(map[string]any)
				id := profile["model"]
				if profile["capability"] != "image" || slices.Contains(previousModels, id) {
					continue
				}
				if !slices.Contains(models, id) {
					models = append(models, id)
					channel["models"] = models
				}
				if !slices.ContainsFunc(profiles, func(raw any) bool {
					saved, _ := raw.(map[string]any)
					return saved["model"] == id
				}) {
					profiles = append(profiles, profile)
					channel["modelProfiles"] = profiles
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
