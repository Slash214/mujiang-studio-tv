package project

import (
	"context"
	"encoding/json"
	"errors"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	"infinite-canvas/backend/internal/repository"
	"strings"
	"time"
	"unicode/utf8"
)

type VoiceAudioStore func(user string, mp3 []byte, durationMs int64) (string, error)

func (s *Service) DesignElevenLabsVoice(ctx context.Context, user string, req elevenlabs.DesignRequest, lib *elevenlabs.Library, store VoiceAudioStore) ([]elevenlabs.Preview, error) {
	if user == "" {
		return nil, kernel.Forbidden("缺少工作区所有者身份")
	}
	text, err := req.Text()
	if err != nil {
		return nil, err
	}
	if req.ModelID == "" {
		req.ModelID = elevenlabs.DesignModel
	}
	now := time.Now()
	log := model.ApiCallLog{ID: kernel.NewID(), UserID: user, ChannelID: elevenlabs.ChannelID, Model: req.ModelID, Source: "voice_design", Capability: "audio", Operation: "voice_design", Method: "POST", Path: "/v1/text-to-voice/design", StartedAt: now, CreatedAt: now, ProviderStatus: "submitted"}
	if err = s.repo.Create(&log); err != nil {
		return nil, err
	}
	audio, cost, upstreamErr := lib.Design(ctx, req.ModelID, strings.TrimSpace(req.Description), text)
	log.DurationMs = time.Since(now).Milliseconds()
	log.Status = model.ApiCallStatusSucceeded
	log.ProviderStatus = "completed"
	if upstreamErr != nil {
		log.Status = model.ApiCallStatusFailed
		log.ProviderStatus = "failed"
		var rejection *elevenlabs.Rejection
		if errors.As(upstreamErr, &rejection) {
			log.StatusCode = rejection.HTTPStatus
			log.ErrorCode = rejection.ProviderCode
			log.Error = rejection.Error()
		}
	}
	usage := map[string]any{"inputCharacters": utf8.RuneCountInString(text)}
	if cost != nil {
		usage["characterCost"] = *cost
		log.UsageAvailable = true
	}
	summary, _ := json.Marshal(usage)
	log.ResponseBody = string(summary)
	log.MediaCount = len(audio)
	if err = s.repo.Save(&log); err != nil {
		return nil, err
	}
	if upstreamErr != nil {
		return nil, upstreamErr
	}
	previews := make([]elevenlabs.Preview, 0, len(audio))
	records := make([]model.ElevenLabsPreview, 0, len(audio))
	for _, a := range audio {
		resource, err := store(user, a.MP3, a.DurationMs)
		if err != nil {
			return nil, err
		}
		a.ResourceID = resource
		previews = append(previews, a.Preview)
		records = append(records, model.ElevenLabsPreview{ResourceID: resource, UserID: user, GeneratedVoiceID: a.GeneratedVoiceID, Language: elevenlabs.DesignLanguage(req.Description, req.PreviewText)})
	}
	if err = s.repo.Create(&records); err != nil {
		return nil, err
	}
	return previews, nil
}

type SaveDesignRequest struct {
	Language         string `json:"language"`
	GeneratedVoiceID string `json:"generatedVoiceId"`
	Name             string `json:"name"`
	Description      string `json:"description"`
	SampleResourceID string `json:"sampleResourceId"`
	ProjectID        string `json:"projectId"`
	CharacterAssetID string `json:"characterAssetId"`
}

type SavedDesign struct {
	Profile   VoiceProfileSummary `json:"profile"`
	Character *CharacterDetail    `json:"character,omitempty"`
}

func (s *Service) SaveElevenLabsDesign(ctx context.Context, user string, req SaveDesignRequest, lib *elevenlabs.Library) (SavedDesign, error) {
	var empty SavedDesign
	language := strings.TrimSpace(req.Language)
	if utf8.RuneCountInString(language) > 80 {
		return empty, kernel.BadAuthRequest("语言最多 80 个字符")
	}
	name, desc := strings.TrimSpace(req.Name), strings.TrimSpace(req.Description)
	if user == "" {
		return empty, kernel.Forbidden("缺少工作区所有者身份")
	}
	if name == "" || utf8.RuneCountInString(name) > 160 || desc == "" || utf8.RuneCountInString(desc) > 1000 || req.GeneratedVoiceID == "" || req.SampleResourceID == "" {
		return empty, kernel.BadAuthRequest("请填写有效的试听、音色名称和描述")
	}
	bind := strings.TrimSpace(req.ProjectID) != "" && strings.TrimSpace(req.CharacterAssetID) != ""
	if bind {
		if _, err := s.ProjectCharacter(user, req.ProjectID, req.CharacterAssetID); err != nil {
			return empty, err
		}
	}
	sample, err := s.repo.ResourceForUser(user, req.SampleResourceID)
	if err != nil || sample == nil || sample.Kind != "audio" || sample.Status != model.ResourceStatusReady {
		return empty, kernel.BadAuthRequest("所选试听资源不可用")
	}
	preview, err := s.repo.DesignPreview(user, req.GeneratedVoiceID, req.SampleResourceID)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return empty, kernel.BadAuthRequest("所选试听与候选音色不匹配")
	}
	if err != nil {
		return empty, err
	}
	if language == "" {
		language = preview.Language
	}
	if language == "" {
		language = elevenlabs.DesignLanguage(desc, "")
	}
	id := preview.VoiceID
	if id == "" {
		claimed, err := s.repo.ClaimVoiceSave(user, req.SampleResourceID)
		if err != nil {
			return empty, err
		}
		if !claimed {
			return empty, kernel.NewAppError(409, "该试听的保存已提交，请先在账号音色库核对结果")
		}
		id, err = lib.Save(ctx, req.GeneratedVoiceID, name, desc)
		if err != nil {
			var status *kernel.AppError
			if errors.As(err, &status) && status.Status >= 400 && status.Status < 500 {
				if releaseErr := s.repo.FinishVoiceSave(user, req.SampleResourceID, ""); releaseErr != nil {
					return empty, releaseErr
				}
			}
			return empty, err
		}
		if err = s.repo.FinishVoiceSave(user, req.SampleResourceID, id); err != nil {
			return empty, err
		}
	}
	var saved SavedDesign
	err = s.repo.Transaction(func(tx *repository.Repository) error {
		scoped := *s
		scoped.repo = tx
		var err error
		saved.Profile, err = scoped.ensureElevenLabsProfile(user, id, name, language, "", req.SampleResourceID)
		if err != nil || !bind {
			return err
		}
		character, err := scoped.ProjectCharacter(user, req.ProjectID, req.CharacterAssetID)
		if err != nil {
			return err
		}
		if character.Character.Voice == nil || character.Character.Voice.Profile.ID != saved.Profile.ID {
			character, err = scoped.BindProjectCharacterVoice(user, req.ProjectID, req.CharacterAssetID, BindCharacterVoiceRequest{VoiceProfileID: saved.Profile.ID})
		}
		saved.Character = &character
		return err
	})
	return saved, err
}
