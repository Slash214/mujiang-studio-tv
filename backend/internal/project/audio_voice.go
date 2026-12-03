package project

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"strconv"
	"strings"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
)

func voiceText(m map[string]any, key string) string {
	value, _ := m[key].(string)
	return strings.TrimSpace(value)
}

// ResolveAudioVoice freezes a verified voice into the provider request at admission.
// Only the owning workspace's persisted canvas may supply a character binding.
func (s *Service) ResolveAudioVoice(ctx context.Context, userID, canvasID string, input map[string]any, verify AccountVoiceVerifier) error {
	if mode := voiceText(input, "mode"); mode != "" && mode != "audio" {
		return nil
	}
	cfg, _ := input["config"].(map[string]any)
	meta, _ := input["metadata"].(map[string]any)
	profileID, accountID := voiceText(meta, "voiceProfileId"), voiceText(meta, "voiceId")
	channel, protocol, model := voiceText(cfg, "channelId"), voiceText(cfg, "interfaceType"), voiceText(cfg, "model")
	selected := channel == elevenlabs.ChannelID || protocol == elevenlabs.ChannelID || strings.HasPrefix(model, elevenlabs.ChannelID+"::")
	if !selected && profileID == "" && accountID == "" {
		return nil
	}
	if userID == "" {
		return kernel.Forbidden("缺少工作区所有者身份")
	}
	if (channel != "" && channel != elevenlabs.ChannelID) || (protocol != "" && protocol != elevenlabs.ChannelID) || (!selected && model != "") {
		return kernel.BadAuthRequest("所选音色需要使用幕匠 ElevenLabs 渠道")
	}
	nodeID := voiceText(meta, "nodeId")
	character, err := s.linkedElevenLabsVoice(userID, canvasID, nodeID)
	if err != nil {
		return err
	}
	language := voiceText(meta, "voiceLanguage")
	var key string
	if character != nil {
		key = character.Voice.Profile.VoiceKey
		if language == "" {
			language = voiceText(character.Definition, "voiceLanguage")
			if language == "" {
				language = character.Voice.Profile.Language
			}
		}
	} else if profileID != "" && accountID != "" {
		return kernel.BadAuthRequest("请只选择一种音色来源")
	} else if profileID != "" {
		profile, err := s.repo.VoiceProfileForUser(userID, profileID)
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return kernel.NotFound("音色档案不存在")
		}
		if err != nil {
			return err
		}
		if profile.Provider != elevenlabs.ChannelID || profile.Status != "active" {
			return kernel.NotFound("音色档案不可用")
		}
		key = profile.VoiceKey
		if language == "" {
			language = profile.Language
		}
	} else {
		key = accountID
		if key == "" {
			key = voiceText(cfg, "audioVoice")
		}
		if key != "" {
			if verify == nil {
				return kernel.NewAppError(503, "无法核对账号音色")
			}
			ids, err := verify(ctx, []string{key})
			if err != nil {
				return err
			}
			if len(ids) != 1 || ids[0] != key {
				return kernel.NotFound("当前账号没有此音色")
			}
		}
	}
	if key == "" {
		err := kernel.BadAuthRequest("请先绑定角色音色或直接选择音色")
		err.Reason = "voice_required"
		return err
	}
	if cfg == nil {
		cfg = map[string]any{}
		input["config"] = cfg
	}
	if meta == nil {
		meta = map[string]any{}
		input["metadata"] = meta
	}
	if model == "" {
		cfg["model"] = "eleven_v4"
		cfg["channelId"] = elevenlabs.ChannelID
	}
	input["mode"] = "audio"
	cfg["audioVoice"] = key
	delete(meta, "resolvedCharacterVoiceKey")
	if character != nil {
		meta["resolvedCharacterVoiceKey"] = key
	} else {
		delete(meta, "resolvedCharacterVersions")
	}
	return applyVoiceOptions(meta, language, character)
}

func applyVoiceOptions(meta map[string]any, language string, character *CharacterCardSummary) error {
	options, _ := meta["providerOptions"].(map[string]any)
	options = maps.Clone(options)
	if options == nil {
		options = map[string]any{}
	}
	settings, _ := options[elevenlabs.ChannelID].(map[string]any)
	settings = maps.Clone(settings)
	if settings == nil {
		settings = map[string]any{}
	}
	if language != "" {
		code := elevenlabs.SpeechLanguage(language)
		if code == "" {
			return kernel.BadAuthRequest("音色语言代码无效")
		}
		settings["language_code"] = code
	}
	if character != nil {
		for _, k := range []string{"stability", "similarity_boost", "style", "speed"} {
			if raw := character.Definition["elevenlabs_"+k]; raw != nil && fmt.Sprint(raw) != "" {
				n, err := strconv.ParseFloat(fmt.Sprint(raw), 64)
				if err != nil {
					return kernel.BadAuthRequest("角色音色参数无效")
				}
				settings[k] = n
			}
		}
	}
	if len(settings) > 0 {
		options[elevenlabs.ChannelID] = settings
		meta["providerOptions"] = options
	}
	return nil
}

func (s *Service) linkedElevenLabsVoice(userID, canvasID, nodeID string) (*CharacterCardSummary, error) {
	if canvasID == "" || nodeID == "" {
		return nil, nil
	}
	canvas, err := s.repo.CanvasProjectForUser(userID, canvasID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, kernel.NotFound("画布不存在")
	}
	if err != nil {
		return nil, err
	}
	if canvas.ProjectID == "" || canvas.PayloadJSON == "" {
		return nil, nil
	}
	var doc struct {
		Nodes []struct {
			ID       string
			Metadata struct{ WorkflowKind, CharacterAssetID string }
		}
		Connections []struct{ FromNodeID, ToNodeID string }
	}
	if err := json.Unmarshal([]byte(canvas.PayloadJSON), &doc); err != nil {
		return nil, err
	}
	sources := map[string]bool{}
	for _, edge := range doc.Connections {
		if edge.ToNodeID == nodeID {
			sources[edge.FromNodeID] = true
		}
	}
	var found *CharacterCardSummary
	for _, node := range doc.Nodes {
		if !sources[node.ID] || node.Metadata.WorkflowKind != "character" || node.Metadata.CharacterAssetID == "" {
			continue
		}
		detail, err := s.ProjectCharacter(userID, canvas.ProjectID, node.Metadata.CharacterAssetID)
		if err != nil {
			return nil, err
		}
		card := detail.Character
		if card.Voice == nil {
			continue
		}
		if card.Voice.Profile.Provider != elevenlabs.ChannelID {
			return nil, kernel.BadAuthRequest("角色音色与 ElevenLabs 渠道不匹配")
		}
		if found != nil {
			return nil, kernel.BadAuthRequest("配音节点只能选择一个已绑音色的角色")
		}
		found = &card
	}
	return found, nil
}
