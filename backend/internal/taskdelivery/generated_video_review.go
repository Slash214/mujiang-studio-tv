package taskdelivery

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"time"

	"infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/assets"
	"infinite-canvas/backend/internal/mediatools"
	"infinite-canvas/backend/internal/model"
)

// Read only the storyboard review descriptor from stored input. Other task
// metadata and provider credentials are irrelevant to local review.
func storyboardReviewRequests(raw string) []mediatools.ReviewRequest {
	var input struct {
		Metadata struct {
			ProviderOptions struct {
				Local struct {
					Shots []mediatools.ReviewRequest `json:"reviewShots"`
				} `json:"mujiang-comfyui"`
			} `json:"providerOptions"`
		} `json:"metadata"`
	}
	if json.Unmarshal([]byte(raw), &input) != nil {
		return nil
	}
	return input.Metadata.ProviderOptions.Local.Shots
}

type StoryboardReviewer struct {
	Resources *asset.Service
	DataDir   string
	Lookup    func(userID, resourceID string) (*model.Resource, error)
}

func (s StoryboardReviewer) Persist(ingestor *Ingestor, task model.Task, result map[string]interface{}, start func(model.Task) func(string), reason func(error) string) (map[string]interface{}, error) {
	stored, err := PersistTaskGeneratedMediaResult(ingestor, task, result, start, reason)
	if err == nil {
		s.attachGeneratedVideoReview(task, stored)
	}
	return stored, err
}

func (s StoryboardReviewer) attachGeneratedVideoReview(task model.Task, result map[string]interface{}) {
	if result == nil {
		return
	}
	shots := storyboardReviewRequests(task.InputJSON)
	if len(shots) == 0 {
		return
	}
	if len(shots) > 32 {
		result["t8Review"] = mediatools.UnavailableReview(shots[:32], "分镜数量超出审片范围")
		return
	}
	for index, shot := range shots {
		if (shot.CardFrames != 0 && (index == 0 || shot.CardFrames != 48 || shot.Transition != "time_jump" || shot.Frames <= 48)) || shot.ID == "" || shot.Frames < 0 || shot.Frames > 2880 || (len(shots) > 1 && shot.Frames == 0) {
			result["t8Review"] = mediatools.UnavailableReview(shots, "分镜时长或标识无效，审片不可用")
			return
		}
	}
	video, _ := result["video"].(map[string]interface{})
	id, _ := video["resourceId"].(string)
	if id == "" {
		key, _ := video["storageKey"].(string)
		id = assets.ResourceID(key)
	}
	if id == "" {
		url, _ := video["url"].(string)
		id = assets.ResourceID(url)
	}
	if !ownedID.MatchString(id) {
		result["t8Review"] = mediatools.UnavailableReview(shots, "视频资源标识无效，审片不可评分")
		return
	}
	resource, err := s.Lookup(task.UserID, id)
	if err != nil || resource == nil || resource.Kind != "video" || resource.UserID != task.UserID {
		result["t8Review"] = mediatools.UnavailableReview(shots, "视频尚未保存为可读取的本地资源，审片不可用")
		return
	}
	file, err := asset.NewFileStore(s.DataDir).Open(resource.ObjectKey)
	if err != nil {
		result["t8Review"] = mediatools.UnavailableReview(shots, "无法打开本地视频，审片不可用")
		return
	}
	defer file.Close()
	if !reviewFileKind(file, "video") {
		result["t8Review"] = mediatools.UnavailableReview(shots, "视频不是可独立读取的本地媒体，审片不可评分")
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	report := mediatools.ReviewLocalVideo(ctx, file.Name(), shots, func(index int, image []byte) (string, error) {
		identity := fmt.Sprintf("%s:review:%s:%d", task.ID, resource.ID, index)
		sheet, err := s.Resources.UploadLocalFile(task.UserID, "storyboard-review.jpg", int64(len(image)), "image", 960, 480, 0, bytes.NewReader(image), identity)
		if err != nil {
			return "", err
		}
		return assets.FileURL(sheet.ID), nil
	})
	s.directorQuality(context.Background(), task.UserID, file.Name(), shots, &report)
	result["t8Review"] = report
}
