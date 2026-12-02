package plugins

import (
	"testing"

	"infinite-canvas/backend/internal/protocol"
)

func TestComfyRepairPreservesValidProfileAndReplacesWrongCapability(t *testing.T) {
	provider := &protocol.ManifestProvider{ID: "local-provider", Auth: protocol.ManifestAuth{Type: "none"}}
	profile := map[string]any{"model": "workflow", "capability": "image", "protocol": "openai-image", "authType": "bearer", "capabilityConfig": map[string]any{"image": map[string]any{}}}
	if !repairComfyProfile(profile, "video", provider) || profile["capability"] != "video" || profile["protocol"] != provider.ID || profile["authType"] != provider.Auth.Type || profile["capabilityConfig"] != nil {
		t.Fatalf("obsolete image profile survived: %v", profile)
	}
	profile["capabilityConfig"] = map[string]any{"video": map[string]any{"defaultRatio": "9:16"}}
	if repairComfyProfile(profile, "video", provider) {
		t.Fatal("correct profile changed on subsequent startup")
	}
}
