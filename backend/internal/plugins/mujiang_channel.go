package plugins

import (
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"os"
	"reflect"

	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/workspace"
)

func (c *Runtime) upgradeMujiangChannel() error {
	const id = workspace.MujiangComfyUIChannelID
	record, ok := c.plugins[id]
	if !ok || record.Source != OriginOfficial {
		return nil
	}
	var manifest protocol.Manifest
	if err := json.Unmarshal(record.Raw, &manifest); err != nil {
		return err
	}
	var provider *protocol.ManifestProvider
	for i := range manifest.Contributes.Providers {
		if manifest.Contributes.Providers[i].ID == id {
			provider = &manifest.Contributes.Providers[i]
			break
		}
	}
	if provider == nil {
		return nil
	}
	file, _, err := c.ResolvePackageFile(id, "/presets.json")
	if err != nil {
		return err
	}
	data, err := os.ReadFile(file)
	if err != nil {
		return err
	}
	var catalog struct {
		Video     map[string]any `json:"videoCapability"`
		Workflows []struct {
			ID         string
			UsageSlot  string
			References map[string]any
			Capability string
		}
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return err
	}
	if catalog.Video == nil {
		return nil
	}
	slots := make(map[string]string)
	capabilities := make(map[string]string)
	references := make(map[string]map[string]any)
	for _, workflow := range catalog.Workflows {
		capabilities[workflow.ID] = workflow.Capability
		if capabilities[workflow.ID] == "" {
			capabilities[workflow.ID] = "video"
		}
		slots[workflow.ID] = workflow.UsageSlot
		references[workflow.ID] = workflow.References
	}
	store, err := workspace.NewProviderConfig(c.dataDir)
	if err != nil {
		return err
	}
	for attempt := 0; attempt < 2; attempt++ {
		config, revision, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			return err
		}
		changed := false
		channels, _ := config["channels"].([]any)
		for _, raw := range channels {
			channel, _ := raw.(map[string]any)
			if channel["id"] != id {
				continue
			}
			if channel["interfaceType"] != id {
				channel["interfaceType"] = id
				changed = true
			}
			profiles, _ := channel["modelProfiles"].([]any)
			for _, entry := range profiles {
				profile, _ := entry.(map[string]any)
				model, _ := profile["model"].(string)
				slot := slots[model]
				if slot == "" {
					continue
				}
				if repairComfyProfile(profile, capabilities[model], slot, provider, catalog.Video) {
					changed = true
				}
				if syncWorkflowReferences(profile, references[model]) {
					changed = true
				}
			}
		}
		if !changed {
			return nil
		}
		body, err := json.Marshal(config)
		if err != nil {
			return err
		}
		_, err = store.SaveLocalModelConfigRevision(body, revision)
		if err == nil {
			slog.Info("已按插件定义更新模型渠道", "channel", id)
		}
		if !errors.Is(err, workspace.ErrProviderConfigRevisionConflict) {
			return err
		}
	}
	return workspace.ErrProviderConfigRevisionConflict
}

// Only replace the exact duration objects emitted by the two previous catalogs.
// Preserve other settings (including reference limits) and custom duration objects.
func upgradeMujiangDuration(capability, duration any) bool {
	config, _ := capability.(map[string]any)
	video, _ := config["video"].(map[string]any)
	old := video["duration"]
	generic := map[string]any{"selection": "range", "min": 1.0, "max": 15.0, "step": 1.0, "default": 6.0}
	fractional := map[string]any{"selection": "range", "continuous": true, "min": 124.0 / 24, "max": 362.0 / 24, "step": 1.0 / 24, "default": 8.0}
	if !reflect.DeepEqual(old, generic) && !reflect.DeepEqual(old, fractional) {
		return false
	}
	video["duration"] = duration
	return true
}

// repairComfyProfile reconciles provider-owned fields without losing workflow-specific options.
func repairComfyProfile(profile map[string]any, capability, slot string, provider *protocol.ManifestProvider, defaults map[string]any) bool {
	changed := false
	if profile["capability"] != capability {
		profile["capability"] = capability
		if capability == "image" {
			profile["capabilityConfig"] = workspace.MujiangImageCapability(profile["model"].(string))
		}
		changed = true
	}
	if capability == "video" {
		operation := map[string]string{"video_t2v": "text_to_video", "video_i2v": "image_to_video", "video_fl2v": "image_to_video", "video_r2v": "reference_to_video"}[slot]
		if operation != "" && repairComfyVideo(profile, operation, slot, defaults) {
			changed = true
		}
	}
	for key, value := range map[string]string{"protocol": provider.ID, "authType": provider.Auth.Type} {
		if profile[key] != value {
			profile[key] = value
			changed = true
		}
	}
	return changed
}

func repairComfyVideo(profile map[string]any, operation, slot string, defaults map[string]any) bool {
	config, _ := profile["capabilityConfig"].(map[string]any)
	video, _ := config["video"].(map[string]any)
	if len(video) == 0 {
		if config == nil {
			config = map[string]any{}
			profile["capabilityConfig"] = config
		}
		delete(config, "image")
		config["version"] = 1
		video = maps.Clone(defaults)
		video["references"] = map[string]any{}
		if slot == "video_fl2v" {
			video["references"] = map[string]any{"maxImages": 2}
		}
		video["operations"] = []any{operation}
		video["defaultOperation"] = operation
		config["video"] = video
		return true
	}
	changed := false
	if _, ok := config["image"]; ok {
		delete(config, "image")
		changed = true
	}
	if _, ok := video["generateAudio"]; !ok {
		video["generateAudio"] = defaults["generateAudio"]
		changed = true
	}
	if upgradeMujiangDuration(config, defaults["duration"]) {
		changed = true
	}
	return changed
}

func syncWorkflowReferences(profile, limits map[string]any) bool {
	if len(limits) == 0 || profile["capabilitySource"] == "user" {
		return false
	}
	config, _ := profile["capabilityConfig"].(map[string]any)
	video, _ := config["video"].(map[string]any)
	if video == nil {
		return false
	}
	refs, _ := video["references"].(map[string]any)
	if refs == nil {
		refs = map[string]any{}
		video["references"] = refs
	}
	changed := false
	for key, value := range limits {
		if !reflect.DeepEqual(refs[key], value) {
			refs[key] = value
			changed = true
		}
	}
	// The external image_to_video operation may carry a pinned opening plus audio,
	// even though Director samples that combination as an internal r2v segment.
	ops, _ := video["operationReferences"].(map[string]any)
	if ops == nil {
		ops = map[string]any{}
		video["operationReferences"] = ops
	}
	frame, _ := ops["image_to_video"].(map[string]any)
	if frame == nil {
		frame = map[string]any{}
		ops["image_to_video"] = frame
	}
	if !reflect.DeepEqual(frame["maxAudios"], limits["maxAudios"]) {
		frame["maxAudios"] = limits["maxAudios"]
		changed = true
	}
	return changed
}
