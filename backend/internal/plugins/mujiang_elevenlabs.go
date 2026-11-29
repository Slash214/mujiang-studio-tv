package plugins

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"

	"infinite-canvas/backend/internal/workspace"
)

const elevenLabsID = "mujiang-elevenlabs"

func elevenLabsDir(officialDir string) string {
	return filepath.Join(filepath.Dir(officialDir), "plugins", elevenLabsID)
}

func withElevenLabsPackage(names []string, officialDir string) []string {
	if _, err := os.Stat(filepath.Join(elevenLabsDir(officialDir), "package.json")); err != nil {
		return names
	}
	return append(append([]string(nil), names...), elevenLabsID)
}

func elevenLabsPackageRoot(id, officialDir, root string, ok bool) (string, bool) {
	if id == elevenLabsID {
		return elevenLabsDir(officialDir), true
	}
	return root, ok
}

func provisionShippedElevenLabs(id string, enabled bool, dir string) {
	if id != elevenLabsID || !enabled {
		return
	}
	store, err := workspace.NewProviderConfig(dir)
	if err == nil {
		err = provisionElevenLabsChannel(store)
	}
	if err != nil {
		log.Printf("跳过 ElevenLabs 可选渠道登记：%v", err)
	}
}

type elevenLabsStore interface {
	ReadRedactedStoredModelConfig() (map[string]any, int64, error)
	SaveLocalModelConfigRevision([]byte, int64) (int64, error)
}

func provisionElevenLabsChannel(store elevenLabsStore) error {
	for attempt := 0; attempt < 2; attempt++ {
		config, rev, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			return err
		}
		changed, err := addElevenLabsChannel(config)
		if !changed || err != nil {
			return err
		}
		body, err := json.Marshal(config)
		if err != nil {
			return err
		}
		_, err = store.SaveLocalModelConfigRevision(body, rev)
		if !errors.Is(err, workspace.ErrProviderConfigRevisionConflict) {
			return err
		}
	}
	return workspace.ErrProviderConfigRevisionConflict
}

func addElevenLabsChannel(config map[string]any) (bool, error) {
	channels, ok := config["channels"].([]any)
	if !ok && config["channels"] != nil {
		return false, fmt.Errorf("channels 必须是数组")
	}
	for _, item := range channels {
		channel, _ := item.(map[string]any)
		if channel["id"] == elevenLabsID {
			return false, nil
		}
	}
	const model = "eleven_multilingual_v2"
	config["channels"] = append(channels, map[string]any{
		"id": elevenLabsID, "interfaceType": elevenLabsID, "name": "幕匠 ElevenLabs", "enabled": false,
		"scope": "user", "apiFormat": "openai", "baseUrl": "https://api.elevenlabs.io",
		"models": []string{model}, "modelProfiles": []any{map[string]any{
			"model": model, "displayName": "ElevenLabs 角色配音", "capability": "audio",
			"protocol": elevenLabsID, "authType": "header",
		}},
	})
	return true, nil
}
