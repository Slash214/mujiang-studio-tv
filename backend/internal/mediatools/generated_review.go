package mediatools

import (
	"context"
	"fmt"
	"math"
	"os/exec"
	"time"
)

type ReviewRequest struct {
	CardFrames  int               `json:"cardFrames,omitempty"`
	ID          string            `json:"id"`
	Frames      int               `json:"frames"`
	Transition  string            `json:"transition,omitempty"`
	Dialogue    string            `json:"dialogue,omitempty"`
	References  []ReviewReference `json:"references,omitempty"`
	HasDialogue *bool             `json:"hasDialogue"`
}
type ReviewReference struct {
	Name    string `json:"name"`
	ImageID string `json:"imageId,omitempty"`
	VoiceID string `json:"voiceId,omitempty"`
}
type QualityCheck struct {
	Kind   string `json:"kind"`
	Status string `json:"status"`
	Detail string `json:"detail"`
}
type ShotReview struct {
	QualityChecks   []QualityCheck `json:"qualityChecks,omitempty"`
	BoundaryCut     bool           `json:"boundaryCut,omitempty"`
	ID              string         `json:"id"`
	StartSeconds    float64        `json:"startSeconds"`
	EndSeconds      float64        `json:"endSeconds"`
	ContactSheetURL string         `json:"contactSheetUrl,omitempty"`
	SceneCuts       []float64      `json:"sceneCuts"`
	SpeechDetected  *bool          `json:"speechDetected,omitempty"`
	Warnings        []string       `json:"warnings"`
}
type VideoReview struct {
	Status string       `json:"status"`
	Shots  []ShotReview `json:"shots"`
}
type SaveSheet func(int, []byte) (string, error)

func newReview(requests []ReviewRequest) VideoReview {
	r := VideoReview{Status: "ok"}
	var frame int
	for _, s := range requests {
		begin := frame
		frame += s.Frames
		r.Shots = append(r.Shots, ShotReview{ID: s.ID, StartSeconds: float64(begin+s.CardFrames) / 24, EndSeconds: float64(frame) / 24, SceneCuts: []float64{}, Warnings: []string{}})
	}
	return r
}

func UnavailableReview(requests []ReviewRequest, warning string) VideoReview {
	r := newReview(requests)
	r.Status = "warning"
	for i := range r.Shots {
		r.Shots[i].Warnings = []string{warning}
	}
	return r
}

// ReviewLocalVideo only reads a materialized owned video.
func ReviewLocalVideo(ctx context.Context, path string, requests []ReviewRequest, save SaveSheet) VideoReview {
	r := newReview(requests)
	info, err := ProbeLocal(ctx, path)
	if err != nil || !info.HasVideo {
		return UnavailableReview(requests, "无法读取已生成视频，审片不可用")
	}
	bin, err := ResolveFFmpeg()
	if err != nil {
		return UnavailableReview(requests, "缺少视频处理工具，审片不可用")
	}
	duration := float64(info.VideoDurationMs) / 1000
	if duration <= 0 {
		duration = float64(info.DurationMs) / 1000
	}
	scanCuts(ctx, bin, path, &r, requests)
	for i := range r.Shots {
		s := &r.Shots[i]
		if len(r.Shots) == 1 {
			s.EndSeconds = duration
		} else {
			s.EndSeconds = math.Min(s.EndSeconds, duration)
		}
		if s.EndSeconds <= s.StartSeconds || s.EndSeconds-s.StartSeconds > 120 {
			s.Warnings = append(s.Warnings, "视频范围不完整，审片不可用")
			r.Status = "warning"
			continue
		}
		reviewShot(ctx, bin, path, s, requests[i].HasDialogue, info.HasAudio, i, save)
		if len(s.Warnings) > 0 {
			r.Status = "warning"
		}
	}
	return r
}

func reviewShot(ctx context.Context, bin, path string, s *ShotReview, dialogue *bool, hasAudio bool, index int, save SaveSheet) {
	duration := s.EndSeconds - s.StartSeconds
	// trim precedes all temporal filters, which otherwise see subsequent shots.
	trim := fmt.Sprintf("trim=duration=%.6f,setpts=PTS-STARTPTS,", duration)
	input := []string{"-nostdin", "-hide_banner", "-protocol_whitelist", "file,pipe", "-ss", fmt.Sprintf("%.6f", s.StartSeconds), "-i", path}
	run := func(args ...string) ([]byte, error) {
		c, cancel := context.WithTimeout(ctx, 20*time.Second)
		defer cancel()
		cmd := exec.CommandContext(c, bin, append(append([]string{}, input...), args...)...)
		HideConsole(cmd)
		return cmd.Output()
	}
	filter := fmt.Sprintf("%sfps=%.10f:round=near,tpad=stop_mode=clone:stop=12,scale=240:160:force_original_aspect_ratio=decrease,pad=240:160:(ow-iw)/2:(oh-ih)/2,tile=4x3", trim, 12/duration)
	sheet, err := run("-an", "-vf", filter, "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2pipe", "pipe:1")
	if err == nil && len(sheet) > 0 {
		s.ContactSheetURL, err = save(index, sheet)
	}
	if err != nil || s.ContactSheetURL == "" {
		s.Warnings = append(s.Warnings, "12 帧缩略图不可用")
	}
	if dialogue == nil {
		s.Warnings = append(s.Warnings, "缺少台词信息，人声检测不可用")
		return
	}
	if *dialogue {
		return
	}
	speech := false
	if hasAudio {
		pcm, e := run("-t", fmt.Sprintf("%.6f", duration), "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1")
		if e != nil || len(pcm) < 2 {
			s.Warnings = append(s.Warnings, "音轨人声检测不可用")
			return
		}
		for _, interval := range speechRanges(pcm) {
			speech = true
			s.Warnings = append(s.Warnings, fmt.Sprintf("第 %.1f–%.1f 秒检测到人声，但本行没有台词", s.StartSeconds+interval[0], s.StartSeconds+interval[1]))
		}
	}
	s.SpeechDetected = &speech
}
