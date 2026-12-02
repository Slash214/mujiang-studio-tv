package workspace

import "testing"

func TestSettingsSavePreservesPluginDefinitionWhileRotatingCredential(t *testing.T) {
	p := map[string]any{"model": "voice", "capability": "audio", "protocol": "tts", "authType": "header"}
	existing := map[string]any{"channels": []any{map[string]any{"id": MujiangElevenLabsChannelID, "modelProfiles": []any{p}, "enabled": false, "apiKey": "synthetic-old"}}}
	input := map[string]any{"channels": []any{map[string]any{"id": MujiangElevenLabsChannelID, "modelProfiles": []any{map[string]any{"model": "voice", "capability": "image"}}, "enabled": true, "apiKey": "synthetic-new"}}}
	PreserveManagedPluginChannelFields(input, existing)
	channel := input["channels"].([]any)[0].(map[string]any)
	profile := channel["modelProfiles"].([]any)[0].(map[string]any)
	if channel["enabled"] != true || channel["apiKey"] != "synthetic-new" || profile["capability"] != "audio" || profile["authType"] != "header" || profile["protocol"] != "tts" {
		t.Fatal("stale settings replaced the contract or lost the user's credential edit")
	}
}
