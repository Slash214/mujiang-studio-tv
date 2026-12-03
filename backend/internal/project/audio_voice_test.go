package project

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
)

func TestDirectAudioVoiceSelection(t *testing.T) {
	s, db := newTestService(t, nil)
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	p, err := s.ensureElevenLabsProfile("owner", "aaaaaaaaaaaaaaaaaaaa", "A", "zh", "", "")
	if err != nil {
		t.Fatal(err)
	}
	input := func(meta map[string]any) map[string]any {
		return map[string]any{"mode": "audio", "config": map[string]any{}, "metadata": meta}
	}
	verify := func(_ context.Context, ids []string) ([]string, error) { return ids, nil }
	for _, tc := range []struct {
		name       string
		meta       map[string]any
		want, lang string
	}{
		{"account", map[string]any{"voiceId": "bbbbbbbbbbbbbbbbbbbb", "voiceLanguage": "en-US"}, "bbbbbbbbbbbbbbbbbbbb", "en"},
		{"profile", map[string]any{"voiceProfileId": p.ID}, p.VoiceKey, "zh"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			in := input(tc.meta)
			if err := s.ResolveAudioVoice(context.Background(), "owner", "", in, verify); err != nil {
				t.Fatal(err)
			}
			cfg := in["config"].(map[string]any)
			opts := tc.meta["providerOptions"].(map[string]any)[elevenlabs.ChannelID].(map[string]any)
			if cfg["audioVoice"] != tc.want || cfg["model"] != "eleven_v4" || opts["language_code"] != tc.lang {
				t.Fatal("wrong frozen voice, language or default model")
			}
			frozen, err := json.Marshal(in)
			if err != nil {
				t.Fatal(err)
			}
			var worker generation.Input
			if err = json.Unmarshal(frozen, &worker); err != nil {
				t.Fatal(err)
			}
			request := generation.ProtocolRequestFromInput(worker)
			if request.Extra["audioVoice"] != tc.want || request.ProviderOptions[elevenlabs.ChannelID]["language_code"] != tc.lang || request.Model != "eleven_v4" {
				t.Fatal("queued task lost verified values before adapter dispatch")
			}

		})
	}
	for _, tc := range []struct {
		user   string
		meta   map[string]any
		reason string
		status int
	}{
		{"other", map[string]any{"voiceProfileId": p.ID}, "", 404},
		{"owner", map[string]any{"voiceId": "bbbbbbbbbbbbbbbbbbbb"}, "", 404},
		{"owner", map[string]any{}, "voice_required", 400},
		{"owner", map[string]any{"voiceId": "bbbbbbbbbbbbbbbbbbbb", "voiceProfileId": p.ID}, "", 400},
	} {
		in := input(tc.meta)
		in["config"].(map[string]any)["channelId"] = elevenlabs.ChannelID
		err := s.ResolveAudioVoice(context.Background(), tc.user, "", in, func(context.Context, []string) ([]string, error) { return nil, nil })
		var app *kernel.AppError
		if !errors.As(err, &app) || app.Status != tc.status || (tc.reason != "" && string(app.Reason) != tc.reason) {
			t.Fatalf("unexpected error %v", err)
		}
	}
}

func TestDirectAudioVoiceBoundCharacterAndNodeLanguage(t *testing.T) {
	s, db := newTestService(t, nil)
	sqlDB, _ := db.DB()
	defer sqlDB.Close()
	pr := seedProject(t, db, model.Project{ID: "p", UserID: "owner", Name: "短剧"})
	c, err := s.CreateProjectCharacter("owner", pr.ID, CreateProjectCharacterRequest{Name: "角色", Definition: map[string]any{"voiceLanguage": "yue"}})
	if err != nil {
		t.Fatal(err)
	}
	v, err := s.ensureElevenLabsProfile("owner", "cccccccccccccccccccc", "角色声", "zh", "", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.BindProjectCharacterVoice("owner", pr.ID, c.Asset.ID, BindCharacterVoiceRequest{VoiceProfileID: v.ID}); err != nil {
		t.Fatal(err)
	}
	graph := map[string]any{"nodes": []any{map[string]any{"id": "card", "metadata": map[string]any{"workflowKind": "character", "characterAssetId": c.Asset.ID}}, map[string]any{"id": "audio", "type": "audio"}}, "connections": []any{map[string]any{"fromNodeId": "card", "toNodeId": "audio"}}}
	payload, _ := json.Marshal(graph)
	if err := s.repo.UpsertCanvasProject(&model.CanvasProject{ID: "canvas", ProjectID: pr.ID, UserID: "owner", PayloadJSON: string(payload)}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ explicit, want string }{{"en", "en"}, {"", "yue"}} {
		meta := map[string]any{"nodeId": "audio", "voiceId": "bbbbbbbbbbbbbbbbbbbb", "voiceLanguage": tc.explicit}
		cfg := map[string]any{"channelId": elevenlabs.ChannelID, "model": "eleven_v3"}
		err := s.ResolveAudioVoice(context.Background(), "owner", "canvas", map[string]any{"mode": "audio", "metadata": meta, "config": cfg}, nil)
		if err != nil {
			t.Fatal(err)
		}
		opt := meta["providerOptions"].(map[string]any)[elevenlabs.ChannelID].(map[string]any)
		if cfg["audioVoice"] != v.VoiceKey || cfg["model"] != "eleven_v3" || opt["language_code"] != tc.want {
			t.Fatal("expected bound voice, explicit node language then character default")
		}
	}
}
