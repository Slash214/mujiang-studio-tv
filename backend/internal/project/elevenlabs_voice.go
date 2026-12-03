package project

import (
	"context"
	"errors"
	"gorm.io/gorm"
	"strings"
	"unicode/utf8"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
)

const elevenLabsCompatibleModels = `["eleven_v4","eleven_v4_turbo","eleven_flash_v2_5","eleven_v3","eleven_multilingual_v2"]`

type CreateElevenLabsVoiceRequest struct {
	VoiceID  string `json:"voiceId"`
	Name     string `json:"name"`
	Language string `json:"language"`
	Timbre   string `json:"timbre"`
}

// Import always rechecks membership, including when an existing profile has its sample already.
func (s *Service) ImportAccountVoice(ctx context.Context, user string, req CreateElevenLabsVoiceRequest, lib *elevenlabs.Library, store VoiceAudioStore) (VoiceProfileSummary, error) {
	return s.CreateElevenLabsVoice(ctx, user, req, func(ctx context.Context, id string) (string, error) {
		voice, err := lib.AccountVoice(ctx, id)
		if err != nil {
			return "", err
		}
		profile, err := s.repo.VoiceProfileByProviderKey(user, elevenlabs.ChannelID, id)
		if err == nil && profile.SampleResourceID != "" {
			return profile.SampleResourceID, nil
		}
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return "", err
		}
		if voice.PreviewURL == "" {
			return "", nil
		}
		data, err := lib.DownloadPreview(ctx, voice)
		if err != nil {
			return "", err
		}
		return store(user, data, 0)
	})
}

type AccountVoiceVerifier func(context.Context, []string) ([]string, error)

func (s *Service) CreateElevenLabsVoice(ctx context.Context, userID string, input CreateElevenLabsVoiceRequest, sample func(context.Context, string) (string, error)) (VoiceProfileSummary, error) {
	name, id := strings.TrimSpace(input.Name), strings.TrimSpace(input.VoiceID)
	language, timbre := strings.TrimSpace(input.Language), strings.TrimSpace(input.Timbre)
	if strings.TrimSpace(userID) == "" {
		return VoiceProfileSummary{}, kernel.Forbidden("缺少工作区所有者身份")
	}
	if name == "" || utf8.RuneCountInString(name) > 160 || utf8.RuneCountInString(language) > 80 || utf8.RuneCountInString(timbre) > 240 {
		return VoiceProfileSummary{}, kernel.BadAuthRequest("请填写音色名称（最多 160 字），语言最多 80 字、音色描述最多 240 字")
	}
	if language == "" {
		language = "zh"
	}
	sampleID, err := sample(ctx, id)
	if err != nil {
		return VoiceProfileSummary{}, err
	}
	if err = ctx.Err(); err != nil {
		return VoiceProfileSummary{}, err
	}
	return s.ensureElevenLabsProfile(userID, id, name, language, timbre, sampleID)
}
func (s *Service) ensureElevenLabsProfile(userID, id, name, language, timbre, sampleID string) (VoiceProfileSummary, error) {
	voice := model.VoiceProfile{ID: kernel.NewID(), UserID: userID, Name: name, Provider: elevenlabs.ChannelID, VoiceKey: id, SampleResourceID: sampleID, Language: language, Timbre: timbre, CompatibleModelsJSON: elevenLabsCompatibleModels, Status: "active"}
	if err := s.repo.EnsureElevenLabsProfile(voice); err != nil {
		return VoiceProfileSummary{}, err
	}
	stored, err := s.repo.VoiceProfileByProviderKey(userID, voice.Provider, id)
	if err != nil {
		return VoiceProfileSummary{}, err
	}
	return voiceProfileSummary(*stored), nil
}
