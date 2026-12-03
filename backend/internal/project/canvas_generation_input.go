package project

import (
	"encoding/json"
	"fmt"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	"infinite-canvas/backend/internal/operations"
	"maps"
	"strconv"
	"strings"
)

func supportsVoiceSample(config map[string]any) bool {
	raw, _ := json.Marshal(config["capabilityConfig"])
	var caps modelcatalog.ModelCapabilityConfig
	_ = json.Unmarshal(raw, &caps)
	return caps.Video != nil && caps.Video.References.MaxAudios > 0
}
func (s *Service) CanvasGenerationInput(userID, canvasID string, target operations.GenerationTarget, nodes map[string]map[string]any, config map[string]any) (map[string]any, error) {
	input := map[string]any{"mode": target.Kind, "prompt": target.Prompt, "config": config, "metadata": map[string]any{"nodeId": target.NodeID, "sourceNodeId": target.NodeID, "outputNodeIds": []string{target.NodeID}, "source": "assistant-production"}}
	for key, value := range target.Metadata {
		input["metadata"].(map[string]any)[key] = value
	}
	for _, key := range []string{"videoStartFrameNodeId", "videoEndFrameNodeId", "videoMiddleFrameNodeId"} {
		if value := target.Parameters[key]; value != "" {
			input["metadata"].(map[string]any)[key] = value
		}
	}
	appendRef := func(id, kind, key string) error {
		if !strings.HasPrefix(key, "resource:") {
			return operations.PreconditionFailed("generation_dependencies_not_ready", "参考素材尚未保存", nil)
		}
		resource, err := s.repo.ResourceForUser(userID, strings.TrimPrefix(key, "resource:"))
		if err != nil {
			return err
		}
		if resource.Status != "ready" || kind != resource.Kind {
			return operations.PreconditionFailed("generation_dependencies_not_ready", "参考素材类型或状态不匹配", nil)
		}
		field := map[string]string{"image": "referenceImages", "video": "referenceVideos", "audio": "referenceAudios"}[kind]
		if field == "" {
			return operations.InvalidArg("unsupported_reference", "不支持的素材类型")
		}
		list, _ := input[field].([]any)
		input[field] = append(list, map[string]any{"id": id, "storageKey": key, "mimeType": resource.MimeType, "width": resource.Width, "height": resource.Height, "durationMs": resource.DurationMs})
		return nil
	}
	samples := map[string]bool{}
	for _, id := range target.ReferenceNodeIDs {
		if node := nodes[id]; node["type"] == "audio" {
			meta, _ := node["metadata"].(map[string]any)
			key, _ := meta["storageKey"].(string)
			samples[strings.TrimPrefix(key, "resource:")] = true
		}
	}
	for _, id := range target.ReferenceNodeIDs {
		node := nodes[id]
		meta, _ := node["metadata"].(map[string]any)
		if meta["status"] == "loading" || meta["taskStatus"] == "queued" || meta["taskStatus"] == "running" || meta["generationSubmissionState"] == "submitting" {
			return nil, operations.PreconditionFailed("generation_dependencies_not_ready", "参考素材仍在生成，请等待原任务保存", nil)
		}
		if assetID, _ := meta["characterAssetId"].(string); assetID != "" && meta["workflowKind"] == "character" {
			canvas, err := s.repo.CanvasProjectMetadata(userID, canvasID)
			if err != nil {
				return nil, err
			}
			detail, err := s.ProjectCharacter(userID, canvas.ProjectID, assetID)
			if err != nil {
				return nil, err
			}
			card := detail.Character
			metadata := input["metadata"].(map[string]any)
			versions, _ := metadata["resolvedCharacterVersions"].([]any)
			metadata["resolvedCharacterVersions"] = append(versions, map[string]string{"assetId": assetID, "versionId": card.VersionID})
			if target.Kind == "audio" && len(versions) > 0 {
				return nil, operations.InvalidArg("ambiguous_voice", "角色配音一次只能引用一个角色卡")
			}
			if v := card.Voice; v != nil && target.Kind == "audio" {
				config["audioVoice"] = v.Profile.VoiceKey
				metadata["resolvedCharacterVoiceKey"] = v.Profile.VoiceKey
				if v.Profile.Provider == "mujiang-elevenlabs" {
					opts, _ := metadata["providerOptions"].(map[string]any)
					if opts == nil {
						opts = map[string]any{}
					}
					// Work on a copy so the audit snapshot retains the submitted node options.
					all := maps.Clone(opts)
					voice, _ := opts[v.Profile.Provider].(map[string]any)
					voice = maps.Clone(voice)
					if voice == nil {
						voice = map[string]any{}
					}
					lang, _ := card.Definition["voiceLanguage"].(string)
					if lang == "" {
						lang = v.Profile.Language
					}
					if val := elevenlabs.SpeechLanguage(lang); val != "" {
						voice["language_code"] = val
					}
					for _, k := range []string{"stability", "similarity_boost", "style", "speed"} {
						if raw := card.Definition["elevenlabs_"+k]; raw != nil && fmt.Sprint(raw) != "" {
							n, err := strconv.ParseFloat(fmt.Sprint(raw), 64)
							if err != nil {
								return nil, operations.InvalidArg("invalid_voice_setting", "角色音色参数无效")
							}
							voice[k] = n
						}
					}
					all[v.Profile.Provider] = voice
					metadata["providerOptions"] = all
				}
				continue
			}
			if target.Kind == "video" && card.Voice != nil && supportsVoiceSample(config) {
				sample := card.Voice.Profile.SampleResourceID
				if sample != "" && !samples[sample] {
					if err := appendRef(id+"-voice", "audio", "resource:"+sample); err != nil {
						return nil, err
					}
					samples[sample] = true
				}
			}
			var image string
			for _, role := range []string{"turnaround_sheet", "primary", "front", "side", "back"} {
				for _, rep := range card.Representations {
					if rep.Role == role {
						image = rep.ResourceID
						break
					}
				}
				if image != "" {
					break
				}
			}
			if image == "" {
				return nil, operations.PreconditionFailed("generation_dependencies_not_ready", "角色缺少参考图或可用音色", nil)
			}
			if err := appendRef(id, "image", "resource:"+image); err != nil {
				return nil, err
			}
			continue
		}
		key, _ := meta["storageKey"].(string)
		if err := appendRef(id, fmt.Sprint(node["type"]), key); err != nil {
			return nil, err
		}
	}
	return input, nil
}
