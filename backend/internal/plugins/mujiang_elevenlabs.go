package plugins

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"slices"

	"infinite-canvas/backend/internal/workspace"
)

const elevenLabsID = workspace.MujiangElevenLabsChannelID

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

type audioCatalogModel struct {
	ID            string `json:"id"`
	DisplayName   string `json:"displayName"`
	Capability    string `json:"capability"`
	VoiceSettings []any  `json:"voiceSettings"`
}

type audioChannelDefinition struct {
	Name, Protocol, BaseURL, Auth string
	Models                        []audioCatalogModel
}

func readAudioChannelDefinition(root string) (audioChannelDefinition, error) {
	var pkg struct {
		Models []audioCatalogModel `json:"mujiangModels"`
		BeefTV struct {
			Name        string
			Contributes struct {
				Providers []struct {
					ID, BaseURL  string
					Capabilities []string
					Auth         struct{ Type string }
				}
			}
		}
	}
	raw, err := os.ReadFile(filepath.Join(root, "package.json"))
	if err != nil {
		return audioChannelDefinition{}, err
	}
	if err = json.Unmarshal(raw, &pkg); err != nil {
		return audioChannelDefinition{}, err
	}
	for _, p := range pkg.BeefTV.Contributes.Providers {
		if p.ID != elevenLabsID {
			continue
		}
		if p.Auth.Type == "" || len(pkg.Models) == 0 || !slices.Contains(p.Capabilities, "audio") {
			break
		}
		seen := map[string]bool{}
		for _, m := range pkg.Models {
			if m.ID == "" || seen[m.ID] || !slices.Contains(p.Capabilities, m.Capability) {
				return audioChannelDefinition{}, errors.New("invalid plugin model")
			}
			seen[m.ID] = true
		}
		return audioChannelDefinition{pkg.BeefTV.Name, p.ID, p.BaseURL, p.Auth.Type, pkg.Models}, nil
	}
	return audioChannelDefinition{}, errors.New("invalid plugin definition")
}

func provisionShippedElevenLabs(id string, enabled bool, dir, root string) {
	if id != elevenLabsID {
		return
	}
	def, err := readAudioChannelDefinition(root)
	if err == nil {
		var store *workspace.ProviderConfig
		store, err = workspace.NewProviderConfig(dir)
		if err == nil {
			err = provisionElevenLabsChannel(store, def, enabled)
		}
	}
	if err != nil {
		log.Print("ElevenLabs 渠道登记或修复暂未完成")
	}
}

type elevenLabsStore interface {
	ReadRedactedStoredModelConfig() (map[string]any, int64, error)
	SaveLocalModelConfigRevision([]byte, int64) (int64, error)
}

func provisionElevenLabsChannel(store elevenLabsStore, def audioChannelDefinition, create bool) error {
	for attempt := 0; attempt < 2; attempt++ {
		config, rev, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			return err
		}
		changed, err := addElevenLabsChannel(config, def, create)
		if !changed || err != nil {
			return err
		}
		body, err := json.Marshal(config)
		if err != nil {
			return err
		}
		_, err = store.SaveLocalModelConfigRevision(body, rev)
		if err == nil {
			log.Print("已按插件定义登记或修复 ElevenLabs 音频渠道")
			return nil
		}
		if !errors.Is(err, workspace.ErrProviderConfigRevisionConflict) {
			return err
		}
	}
	return workspace.ErrProviderConfigRevisionConflict
}

func addElevenLabsChannel(config map[string]any, def audioChannelDefinition, create bool) (bool, error) {
	channels, ok := config["channels"].([]any)
	if !ok && config["channels"] != nil {
		return false, fmt.Errorf("channels 必须是数组")
	}
	var channel map[string]any
	for _, item := range channels {
		c, _ := item.(map[string]any)
		if c["id"] == elevenLabsID {
			channel = c
			break
		}
	}
	fresh := channel == nil
	if fresh {
		if !create {
			return false, nil
		}
		channel = map[string]any{"id": elevenLabsID, "enabled": false, "scope": "user", "apiFormat": "openai"}
		config["channels"] = append(channels, channel)
	}
	models := make([]any, 0, len(def.Models))
	profiles := make([]any, 0, len(def.Models))
	for _, m := range def.Models {
		models = append(models, m.ID)
		profiles = append(profiles, map[string]any{"model": m.ID, "displayName": m.DisplayName, "capability": m.Capability, "protocol": def.Protocol, "authType": def.Auth, "supportedVoiceSettings": m.VoiceSettings})
	}
	changed := fresh
	// Upgrade the workspace default once when expanding the original v2-only catalog.
	// Existing nodes keep their explicit model; later selections of v2 survive a restart.
	if reflect.DeepEqual(channel["models"], []any{"eleven_multilingual_v2"}) && config["audioModel"] == elevenLabsID+"::eleven_multilingual_v2" {
		config["audioModel"] = elevenLabsID + "::" + def.Models[0].ID
		changed = true
	}
	owned := map[string]any{"name": def.Name, "baseUrl": def.BaseURL, "scope": "user", "apiFormat": "openai", "interfaceType": def.Protocol, "models": models, "modelProfiles": profiles}
	// Older editors also stored the auth override at channel level.
	if _, exists := channel["authType"]; exists {
		owned["authType"] = def.Auth
	}
	for key, value := range owned {
		if !reflect.DeepEqual(channel[key], value) {
			channel[key] = value
			changed = true
		}
	}
	return changed, nil
}
