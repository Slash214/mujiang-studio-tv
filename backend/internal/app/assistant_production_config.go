package app

import (
	"strings"

	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/providerpreset"
)

func (s *Service) assistantGenerationConfig(target operations.GenerationTarget) (map[string]any, error) {
	body, err := s.ReadLocalModelConfig()
	if err != nil {
		return nil, err
	}
	channelID, modelID := modelcatalog.SplitModelKey(target.ModelKey)
	config, found, err := modelcatalog.LocalChannelConfig(body, channelID)
	if err != nil {
		return nil, err
	}
	if !found {
		return nil, operations.PreconditionFailed("generation_model_unavailable", "制作模型已不可用", nil)
	}
	config["model"] = modelID
	for _, profile := range modelcatalog.ParseLocalChannelModels(body) {
		if profile.ChannelID == channelID && profile.Model == modelID && profile.Enabled {
			if profile.Protocol != "" {
				config["interfaceType"] = profile.Protocol
			}
			if target.Kind == "video" && len(profile.DefaultOptions) > 0 {
				config["videoProviderDefaults"] = profile.DefaultOptions
			}
			if profile.CapabilityConfig != nil {
				config["capabilityConfig"] = profile.CapabilityConfig
			}
			if target.Kind == "video" {
				if _, protocol, ok := providerpreset.HostedBeefTVVideoProfile(profile.BaseURL, modelID); ok {
					config["interfaceType"] = protocol
				}
			}
			break
		}
	}
	if target.Kind == "video" {
		catalog, err := modelcatalog.PublicCatalogFromLocalSnapshot(body, s.PluginDomain().LookupWorkflow)
		if err != nil {
			return nil, err
		}
		for _, channel := range catalog.Channels {
			if channel.ID != channelID {
				continue
			}
			for _, model := range channel.Models {
				if model.ModelKey == modelID && model.CapabilityConfig != nil {
					config["capabilityConfig"] = model.CapabilityConfig
					break
				}
			}
		}
	}
	target.ApplyGenerationParameters(config)
	if strings.TrimSpace(stringValue(config["count"])) == "" {
		config["count"] = "1"
	}
	return config, nil
}
