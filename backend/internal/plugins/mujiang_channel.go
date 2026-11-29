package plugins

import (
	"encoding/json"
	"errors"
	"maps"
	"os"
	"reflect"

	"infinite-canvas/backend/internal/workspace"
)

func (c *Runtime) upgradeMujiangChannel() error {
	const id = workspace.MujiangComfyUIChannelID
	if record, ok := c.plugins[id]; !ok || record.Source != OriginOfficial {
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
			ID        string
			UsageSlot string
		}
	}
	if err := json.Unmarshal(data, &catalog); err != nil {
		return err
	}
	if catalog.Video == nil {
		return nil
	}
	slots := make(map[string]string)
	for _, workflow := range catalog.Workflows {
		slots[workflow.ID] = workflow.UsageSlot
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
			if channel["id"] != id || channel["interfaceType"] != id {
				continue
			}
			profiles, _ := channel["modelProfiles"].([]any)
			for _, entry := range profiles {
				profile, _ := entry.(map[string]any)
				model, _ := profile["model"].(string)
				slot := slots[model]
				if slot == "" || profile["protocol"] != id || profile["capability"] != "video" {
					continue
				}
				operation := map[string]string{"video_t2v": "text_to_video", "video_i2v": "image_to_video", "video_r2v": "reference_to_video"}[slot]
				if operation == "" {
					continue
				}
				if capability, exists := profile["capabilityConfig"]; exists {
					config, _ := capability.(map[string]any)
					video, _ := config["video"].(map[string]any)
					if _, exists := video["generateAudio"]; video != nil && !exists {
						video["generateAudio"] = catalog.Video["generateAudio"]
						changed = true
					}
					if upgradeMujiangDuration(capability, catalog.Video["duration"]) {
						changed = true
					}
					continue
				}
				video := maps.Clone(catalog.Video)
				video["references"] = map[string]any{}
				video["operations"] = []string{operation}
				video["defaultOperation"] = operation
				profile["capabilityConfig"] = map[string]any{"version": 1, "video": video}
				changed = true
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
