package plugins

import (
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

func TestComfyRepairPreservesValidProfileAndReplacesWrongCapability(t *testing.T) {
	provider := &protocol.ManifestProvider{ID: "local-provider", Auth: protocol.ManifestAuth{Type: "none"}}
	defaults := map[string]any{"duration": map[string]any{"min": 6.0}, "ratios": []any{"16:9", "9:16"}, "resolutions": []any{"720p", "1080p"}, "generateAudio": map[string]any{"supported": true}}
	for _, wrong := range []map[string]any{
		{"capability": "image", "capabilityConfig": map[string]any{"image": map[string]any{}}},
		{"capability": "video"},
		{"capability": "video", "capabilityConfig": map[string]any{"custom": "keep"}},
		{"capability": "video", "capabilityConfig": map[string]any{"video": nil}},
		{"capability": "video", "capabilityConfig": map[string]any{"video": map[string]any{}}},
	} {
		wrong["model"] = "workflow"
		wrong["protocol"] = "openai-image"
		wrong["authType"] = "bearer"
		if !repairComfyProfile(wrong, "video", "video_i2v", provider, defaults) {
			t.Fatal("repair skipped")
		}
		config := wrong["capabilityConfig"].(map[string]any)
		v := config["video"].(map[string]any)
		if config["image"] != nil || v["duration"] == nil || v["ratios"] == nil || v["resolutions"] == nil || v["generateAudio"] == nil || v["defaultOperation"] != "image_to_video" || wrong["authType"] != "none" || wrong["protocol"] != provider.ID {
			t.Fatal("incomplete video capability")
		}
		v["defaultRatio"] = "9:16"
		if repairComfyProfile(wrong, "video", "video_i2v", provider, defaults) {
			t.Fatal("healthy profile overwritten")
		}
	}
}

func TestSavedFirstLastFrameProfileAcceptsBothFrameInputs(t *testing.T) {
	provider := &protocol.ManifestProvider{ID: "local-provider", Auth: protocol.ManifestAuth{Type: "none"}}
	profile := map[string]any{"model": "workflow", "capability": "video"}
	repairComfyProfile(profile, "video", "video_fl2v", provider, map[string]any{})
	video := profile["capabilityConfig"].(map[string]any)["video"].(map[string]any)
	if video["defaultOperation"] != "image_to_video" || video["references"].(map[string]any)["maxImages"] != 2 {
		t.Fatalf("FL2V must admit both frame slots: %#v", video)
	}
}
