// Package elevenlabs checks requested voice IDs against the current workspace account.
package elevenlabs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/outbound"
)

const officialOrigin = "https://api.elevenlabs.io"
const ChannelID = "mujiang-elevenlabs"
const MaxAccountVoiceIDs = 14
const maxPageBytes = 8 << 20

var voiceIDPattern = regexp.MustCompile("^[A-Za-z0-9]{20}$")

func VerifyAccountVoices(ctx context.Context, ids []string, readConfig func() ([]byte, error)) ([]string, error) {
	client := outbound.OutboundHTTPClient(15 * time.Second)

	return verifyAccountVoices(ctx, ids, readConfig, client)
}

func verifyAccountVoices(ctx context.Context, ids []string, readConfig func() ([]byte, error), client *http.Client) ([]string, error) {
	if len(ids) < 1 || len(ids) > MaxAccountVoiceIDs {
		return nil, kernel.BadAuthRequest("请提供 1 至 14 个 ElevenLabs 音色 ID")
	}
	wanted := make(map[string]bool, len(ids))
	ordered := make([]string, 0, len(ids))
	for _, id := range ids {
		if !voiceIDPattern.MatchString(id) {
			return nil, kernel.BadAuthRequest("ElevenLabs 音色 ID 应为 20 位英文字母或数字")
		}
		if _, exists := wanted[id]; !exists {
			wanted[id] = false
			ordered = append(ordered, id)
		}
	}
	httpClient := *client
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	key, err := accountKey(readConfig)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	query := url.Values{"voice_ids": ordered, "page_size": {"100"}, "include_total_count": {"false"}}
	seen := map[string]bool{}
	found := 0
	for {
		page, err := fetchPage(ctx, &httpClient, key, query)
		if err != nil {
			return nil, err
		}
		for _, voice := range *page.Voices {
			if matched, requested := wanted[voice.ID]; requested && !matched {
				wanted[voice.ID] = true
				found++
			}
		}
		if found == len(ordered) || !*page.HasMore {
			break
		}
		if page.Next == "" || seen[page.Next] {
			return nil, invalidResponse()
		}
		seen[page.Next] = true
		query.Set("next_page_token", page.Next)
	}
	matches := make([]string, 0, found)
	for _, id := range ordered {
		if wanted[id] {
			matches = append(matches, id)
		}
	}
	return matches, nil
}

func accountKey(readConfig func() ([]byte, error)) (string, error) {
	body, err := readConfig()
	if err != nil {
		return "", kernel.NewAppError(412, "无法读取本机的 ElevenLabs 渠道配置")
	}
	var config struct {
		Channels []struct {
			ID      string
			Enabled bool
			BaseURL string
			APIKey  string
		}
	}
	if json.Unmarshal(body, &config) != nil {
		return "", kernel.NewAppError(412, "本机的模型渠道配置格式无效")
	}
	for _, channel := range config.Channels {
		if channel.ID != ChannelID {
			continue
		}
		if channel.Enabled && strings.TrimSuffix(strings.TrimSpace(channel.BaseURL), "/") == officialOrigin && strings.TrimSpace(channel.APIKey) != "" {
			return channel.APIKey, nil
		}
		break
	}
	return "", kernel.NewAppError(412, "请先启用幕匠 ElevenLabs 渠道，并配置官方地址和 API Key")
}

type voicePage struct {
	Voices *[]struct {
		ID          string            `json:"voice_id"`
		Name        string            `json:"name"`
		Category    string            `json:"category"`
		Labels      map[string]string `json:"labels"`
		Description string            `json:"description"`
		PreviewURL  string            `json:"preview_url"`
	} `json:"voices"`
	HasMore *bool  `json:"has_more"`
	Next    string `json:"next_page_token"`
}

func invalidResponse() error {
	return kernel.NewAppError(502, "ElevenLabs 返回的音色列表无效，请稍后重试")
}

func fetchPage(ctx context.Context, client *http.Client, key string, q url.Values) (voicePage, error) {
	var page voicePage
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, officialOrigin+"/v2/voices?"+q.Encode(), nil)
	if err != nil {
		return page, invalidResponse()
	}
	req.Header.Set("xi-api-key", key)
	req.Header.Set("Accept", "application/json")
	response, err := client.Do(req)
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return page, context.Canceled
		}
		return page, kernel.NewAppError(502, "未能连接 ElevenLabs 音色列表，请稍后重试")
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusOK:
	case http.StatusBadRequest:
		var failure struct{ Detail struct{ Status string } }
		if json.NewDecoder(io.LimitReader(response.Body, 8192)).Decode(&failure) == nil && failure.Detail.Status == "api_key_id_used_as_api_key" {
			return page, kernel.NewAppError(412, "ElevenLabs 渠道填入了密钥 ID，请改填 API Key 的密钥值")
		}
		return page, kernel.BadAuthRequest("ElevenLabs 拒绝了音色查询参数")
	case http.StatusUnauthorized, http.StatusForbidden:
		return page, kernel.NewAppError(412, "ElevenLabs 拒绝访问音色列表，请检查渠道凭据及读取权限")
	case http.StatusTooManyRequests:
		return page, kernel.RateLimited("ElevenLabs 限流，请稍后重试")
	default:
		return page, kernel.NewAppError(502, "ElevenLabs 音色列表暂不可用")
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, maxPageBytes+1))
	if err != nil || len(data) > maxPageBytes || bytes.Contains(data, []byte(key)) || json.Unmarshal(data, &page) != nil || page.Voices == nil || page.HasMore == nil {
		return page, invalidResponse()
	}
	return page, nil
}
