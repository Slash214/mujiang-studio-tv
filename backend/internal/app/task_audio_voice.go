package app

import (
	"context"
	"strings"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	"infinite-canvas/backend/internal/operations"
	localproject "infinite-canvas/backend/internal/project"
	localtask "infinite-canvas/backend/internal/task"
)

func (s *Service) taskAudioVoice(projects *localproject.Service) func(string, localtask.CreateRequest, map[string]any) error {
	return func(userID string, req localtask.CreateRequest, input map[string]any) error {
		cfg, _ := input["config"].(map[string]any)
		meta, _ := input["metadata"].(map[string]any)
		direct := kernel.StringValue(meta["voiceId"]) != "" || kernel.StringValue(meta["voiceProfileId"]) != ""
		channel, model := modelcatalog.SplitModelKey(req.Model)
		configuredChannel, configuredModel := modelcatalog.SplitModelKey(kernel.StringValue(cfg["model"]))
		selected := channel == elevenlabs.ChannelID || configuredChannel == elevenlabs.ChannelID || cfg["channelId"] == elevenlabs.ChannelID || cfg["interfaceType"] == elevenlabs.ChannelID
		if !selected && !direct {
			return nil
		}
		if direct && (strings.TrimSpace(req.LogicalModelID) != "" || (channel != "" && channel != elevenlabs.ChannelID)) {
			return kernel.BadAuthRequest("所选音色需要使用幕匠 ElevenLabs 渠道")
		}
		if cfg == nil {
			cfg = map[string]any{}
			input["config"] = cfg
		}
		if configuredChannel == elevenlabs.ChannelID {
			cfg["model"] = configuredModel
			if kernel.StringValue(cfg["channelId"]) == "" {
				cfg["channelId"] = configuredChannel
			}
		}
		if kernel.StringValue(cfg["model"]) == "" && model != "" && (direct || channel == elevenlabs.ChannelID) {
			cfg["model"] = model
			if channel != "" && kernel.StringValue(cfg["channelId"]) == "" {
				cfg["channelId"] = channel
			}
		}
		if err := projects.ResolveAudioVoice(context.Background(), userID, req.ProjectID, input, func(ctx context.Context, ids []string) ([]string, error) {
			return elevenlabs.VerifyAccountVoices(ctx, ids, s.ReadLocalModelConfig)
		}); err != nil {
			return err
		}
		if cfg["channelId"] == elevenlabs.ChannelID {
			routed, err := s.assistantGenerationConfig(operations.GenerationTarget{Kind: "audio", ModelKey: elevenlabs.ChannelID + "::" + kernel.StringValue(cfg["model"])})
			if err != nil {
				return err
			}
			// Local plugin channels are identified by interfaceType; channelId is reserved for system catalog records at admission.
			delete(cfg, "channelId")
			for key, value := range routed {
				cfg[key] = value
			}
		}
		return nil
	}
}
