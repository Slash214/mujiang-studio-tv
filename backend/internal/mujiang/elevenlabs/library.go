package elevenlabs

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"path"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/outbound"
)

type Voice struct {
	ID          string            `json:"voiceId"`
	Name        string            `json:"name"`
	Category    string            `json:"category"`
	Labels      map[string]string `json:"labels"`
	Description string            `json:"description"`
	PreviewURL  string            `json:"previewUrl"`
}
type Page struct {
	Voices []Voice `json:"voices"`
	Next   string  `json:"nextPageToken"`
}

type Library struct {
	config func() ([]byte, error)
	client *http.Client
}

func NewLibrary(config func() ([]byte, error), transport http.RoundTripper) *Library {
	client := *outbound.OutboundHTTPClient(90 * time.Second)
	if transport != nil {
		client.Transport = transport
	}
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &Library{config, &client}
}
func (l *Library) list(ctx context.Context, q url.Values) (Page, error) {
	key, err := accountKey(l.config)
	if err != nil {
		return Page{}, err
	}
	page, err := fetchPage(ctx, l.client, key, q)
	if err != nil {
		return Page{}, err
	}
	result := Page{Voices: make([]Voice, 0, len(*page.Voices))}
	for _, v := range *page.Voices {
		if !voiceIDPattern.MatchString(v.ID) {
			return Page{}, invalidResponse()
		}
		preview := v.PreviewURL
		if preview != "" && !allowedPreview(preview) {
			return Page{}, kernel.NewAppError(502, "ElevenLabs 返回的试听地址不受支持")
		}
		if v.Labels == nil {
			v.Labels = map[string]string{}
		}
		result.Voices = append(result.Voices, Voice{v.ID, v.Name, v.Category, v.Labels, v.Description, preview})
	}
	if *page.HasMore {
		if page.Next == "" || page.Next == q.Get("next_page_token") {
			return Page{}, invalidResponse()
		}
		result.Next = page.Next
	}
	return result, nil
}
func (l *Library) List(ctx context.Context, search, token string) (Page, error) {
	if len(search) > 1024 || len(token) > 4096 {
		return Page{}, kernel.BadAuthRequest("音色搜索词或分页标记过长")
	}
	q := url.Values{"page_size": {"30"}, "include_total_count": {"false"}}
	if search != "" {
		q.Set("search", search)
	}
	if token != "" {
		q.Set("next_page_token", token)
	}
	return l.list(ctx, q)
}
func (l *Library) AccountVoice(ctx context.Context, id string) (Voice, error) {
	if !voiceIDPattern.MatchString(id) {
		return Voice{}, kernel.BadAuthRequest("ElevenLabs 音色 ID 格式无效")
	}
	p, err := l.list(ctx, url.Values{"voice_ids": {id}, "page_size": {"100"}})
	if err != nil {
		return Voice{}, err
	}
	for _, v := range p.Voices {
		if v.ID == id {
			return v, nil
		}
	}
	return Voice{}, kernel.BadAuthRequest("当前 ElevenLabs 账号中没有此音色")
}
func allowedPreview(raw string) bool {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.User != nil || u.Fragment != "" || strings.ContainsAny(u.Path, "\\%") || path.Clean(u.Path) != u.Path {
		return false
	}
	return (u.Host == "storage.googleapis.com" && strings.HasPrefix(u.Path, "/eleven-public-prod/")) ||
		(u.Host == "eleven-public-prod.storage.googleapis.com" && strings.HasPrefix(u.Path, "/")) ||
		(u.Host == "api.elevenlabs.io" && strings.HasPrefix(u.Path, "/v1/voices/"))
}

// The URL comes exclusively from the authenticated account lookup, never the local request.
func (l *Library) DownloadPreview(ctx context.Context, v Voice) ([]byte, error) {
	if !allowedPreview(v.PreviewURL) {
		return nil, kernel.BadAuthRequest("音色试听地址无效")
	}
	req, err := http.NewRequestWithContext(ctx, "GET", v.PreviewURL, nil)
	if err != nil {
		return nil, invalidResponse()
	}
	res, err := l.client.Do(req)
	if err != nil {
		return nil, kernel.NewAppError(502, "无法下载 ElevenLabs 试听")
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, maxAudioBytes+1))
	if err != nil || res.StatusCode != 200 || !validMP3(data) {
		return nil, kernel.NewAppError(502, "ElevenLabs 试听下载失败或不是有效 MP3")
	}
	return data, nil
}

const maxAudioBytes = 16 << 20

func validMP3(b []byte) bool {
	return len(b) >= 4 && len(b) <= maxAudioBytes && (bytes.HasPrefix(b, []byte("ID3")) || b[0] == 0xff && b[1]&0xe0 == 0xe0)
}
func (l *Library) post(ctx context.Context, endpoint string, payload any, target any, limit int64) (http.Header, error) {
	key, err := accountKey(l.config)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, invalidResponse()
	}
	req, err := http.NewRequestWithContext(ctx, "POST", officialOrigin+endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, invalidResponse()
	}
	req.Header.Set("xi-api-key", key)
	req.Header.Set("Content-Type", "application/json")
	res, err := l.client.Do(req)
	if err != nil {
		return nil, kernel.NewAppError(502, "ElevenLabs 调用未完成，请检查账号后再操作")
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		switch res.StatusCode {
		case 400, 422:
			return res.Header, kernel.BadAuthRequest("ElevenLabs 拒绝了音色参数，请检查名称和描述")
		case 401, 403:
			return res.Header, kernel.NewAppError(412, "ElevenLabs 拒绝访问，请检查渠道凭据及权限")
		case 429:
			return res.Header, kernel.RateLimited("ElevenLabs 限流，请稍后再试")
		}
		return res.Header, kernel.NewAppError(502, "ElevenLabs 未接受本次音色操作")
	}
	data, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || int64(len(data)) > limit || bytes.Contains(data, []byte(key)) || json.Unmarshal(data, target) != nil {
		return res.Header, invalidResponse()
	}
	return res.Header, nil
}
