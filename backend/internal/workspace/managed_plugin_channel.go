package workspace

import (
	"maps"
	"reflect"
)

const MujiangElevenLabsChannelID = "mujiang-elevenlabs"

// PreserveManagedPluginChannelFields applies to user settings PUTs. Plugin installation
// and startup migrations write directly through ProviderConfig and can update the definition.
func PreserveManagedPluginChannelFields(incoming, existing map[string]any) {
	prior, _ := existing["channels"].([]any)
	next, _ := incoming["channels"].([]any)
	for _, raw := range prior {
		channel, _ := raw.(map[string]any)
		id, _ := channel["id"].(string)
		if id != MujiangElevenLabsChannelID && id != MujiangComfyUIChannelID {
			continue
		}
		// Local generation settings publish a revised ComfyUI catalog in this same save.
		if id == MujiangComfyUIChannelID && !reflect.DeepEqual(incoming["comfyUI"], existing["comfyUI"]) {
			continue
		}
		found := false
		for i, value := range next {
			submitted, _ := value.(map[string]any)
			if submitted["id"] != id {
				continue
			}
			kept := maps.Clone(channel)
			for _, field := range []string{"apiKey", "enabled"} {
				if value, ok := submitted[field]; ok {
					kept[field] = value
				}
			}
			next[i] = kept
			found = true
		}
		if !found {
			next = append(next, channel)
		}
		incoming["channels"] = next
	}
}
