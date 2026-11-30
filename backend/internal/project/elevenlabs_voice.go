package project

import (
	"context"
	"slices"
	"strings"
	"unicode/utf8"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
)

type CreateElevenLabsVoiceRequest struct {
	VoiceID  string `json:"voiceId"`
	Name     string `json:"name"`
	Language string `json:"language"`
	Timbre   string `json:"timbre"`
}

type AccountVoiceVerifier func(context.Context, []string) ([]string, error)

func (s *Service) CreateElevenLabsVoice(ctx context.Context, userID string, input CreateElevenLabsVoiceRequest, verify AccountVoiceVerifier) (VoiceProfileSummary, error) {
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
	ids, err := verify(ctx, []string{id})
	if err != nil {
		return VoiceProfileSummary{}, err
	}
	if !slices.Contains(ids, id) {
		return VoiceProfileSummary{}, kernel.BadAuthRequest("当前 ElevenLabs 账号中没有此音色，请先添加到账号再重试")
	}
	if err := ctx.Err(); err != nil {
		return VoiceProfileSummary{}, err
	}
	voice := model.VoiceProfile{ID: kernel.NewID(), UserID: userID, Name: name, Provider: elevenlabs.ChannelID, VoiceKey: id, Language: language, Timbre: timbre, CompatibleModelsJSON: `["eleven_multilingual_v2"]`, Status: "active"}
	if err := s.repo.EnsureVoiceProfiles([]model.VoiceProfile{voice}); err != nil {
		return VoiceProfileSummary{}, err
	}
	stored, err := s.repo.VoiceProfileByProviderKey(userID, voice.Provider, id)
	if err != nil {
		return VoiceProfileSummary{}, err
	}
	return voiceProfileSummary(*stored), nil
}
