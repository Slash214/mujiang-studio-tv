package elevenlabs

import (
	"context"
	"infinite-canvas/backend/internal/kernel"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
)

const DesignModel = "eleven_ttv_v3"

type DesignRequest struct {
	ModelID     string `json:"modelId"`
	Description string `json:"description"`
	PreviewText string `json:"previewText"`
	Confirmed   bool   `json:"confirmed"`
}
type Preview struct {
	GeneratedVoiceID string `json:"generatedVoiceId"`
	ResourceID       string `json:"resourceId"`
	DurationMs       int64  `json:"durationMs"`
}
type AudioPreview struct {
	Preview
	MP3 []byte
}

func designText(req DesignRequest) (string, error) {
	if !req.Confirmed {
		return "", kernel.BadAuthRequest("请先确认使用 ElevenLabs 额度生成试听")
	}
	if req.ModelID != "" && req.ModelID != DesignModel && req.ModelID != "eleven_multilingual_ttv_v2" {
		return "", kernel.BadAuthRequest("不支持的 ElevenLabs 声音设计模型")
	}
	desc := []rune(strings.TrimSpace(req.Description))
	if len(desc) < 20 || len(desc) > 1000 {
		return "", kernel.BadAuthRequest("人物声音描述需要 20 至 1000 个字符")
	}
	text := strings.TrimSpace(req.PreviewText)
	if utf8.RuneCountInString(text) > 1000 {
		return "", kernel.BadAuthRequest("试听台词最多 1000 个字符")
	}
	if utf8.RuneCountInString(text) < 100 {
		excerpt := string(desc[:min(80, len(desc))])
		text = strings.TrimSpace(text + " 我会用平常说话的声音，读一段简短的介绍。人物设定里是这样描述我的：" + excerpt + "。今天我照常打开窗户，听了一会儿街上的声音，然后把桌上的东西收好。接下来我会把事情一件一件说清楚，让你听听我说话时自然的节奏和停顿。")
	}
	return text, nil
}
func (l *Library) Design(ctx context.Context, modelID, description, text string) ([]AudioPreview, *int64, error) {
	var out struct {
		Previews []struct {
			ID      string  `json:"generated_voice_id"`
			Audio   []byte  `json:"audio_base_64"`
			Seconds float64 `json:"duration_secs"`
		} `json:"previews"`
	}
	h, err := l.post(ctx, "/v1/text-to-voice/design", map[string]string{"model_id": modelID, "voice_description": description, "text": text}, &out, 64<<20)
	var cost *int64
	if n, e := strconv.ParseInt(h.Get("character-cost"), 10, 64); e == nil && n >= 0 {
		cost = &n
	}
	if err != nil {
		return nil, cost, err
	}
	if len(out.Previews) == 0 {
		return nil, cost, invalidResponse()
	}
	previews := make([]AudioPreview, 0, len(out.Previews))
	seen := map[string]bool{}
	for _, p := range out.Previews {
		if !voiceIDPattern.MatchString(p.ID) || seen[p.ID] || !validMP3(p.Audio) || p.Seconds <= 0 || p.Seconds > 86400 {
			return nil, cost, invalidResponse()
		}
		seen[p.ID] = true
		previews = append(previews, AudioPreview{Preview: Preview{GeneratedVoiceID: p.ID, DurationMs: int64(math.Round(1000 * p.Seconds))}, MP3: p.Audio})
	}
	return previews, cost, nil
}
func (l *Library) Save(ctx context.Context, id, name, desc string) (string, error) {
	var out struct {
		ID string `json:"voice_id"`
	}
	_, err := l.post(ctx, "/v1/text-to-voice", map[string]string{"voice_name": name, "voice_description": desc, "generated_voice_id": id}, &out, 1<<20)
	if err != nil {
		return "", err
	}
	if !voiceIDPattern.MatchString(out.ID) {
		return "", invalidResponse()
	}
	return out.ID, nil
}
func (r DesignRequest) Text() (string, error) { return designText(r) }
