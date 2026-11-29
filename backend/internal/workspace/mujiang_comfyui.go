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
	for _, raw := range workflows {
		workflow, _ := raw.(map[string]any)
		id, _ := workflow["workflowId"].(string)
		switch id {
		case "IV2-图生视频", "T2V-文生视频", "fasth3-omni-r2v-8step":
		default:
			continue
		}
		if capability := workflow["capability"]; capability != nil && capability != "" && capability != "video" {
			continue
		}
		if slices.Contains(models, any(id)) {
			continue
		}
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

func provisionMujiangComfyUIChannel(incoming, previous map[string]any) {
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
