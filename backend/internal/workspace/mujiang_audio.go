package workspace

import (
	"encoding/json"
	"fmt"
	"maps"
	"slices"
)

// Audio support is the catalog capability intersected with the saved export graph.
// A missing graph has unknown capabilities. Save (API Format) workflows expose
// links directly. Editor exports keep links on the named input sockets.
func mujiangWorkflowHasAudio(raw any) bool {
	graph, _ := raw.(map[string]any)
	if encoded, ok := raw.(string); ok {
		if err := json.Unmarshal([]byte(encoded), &graph); err != nil {
			return true
		}
	}
	if len(graph) == 0 {
		return true
	}
	if nodes, ok := graph["nodes"].([]any); ok {
		return mujiangEditorAudio(graph, nodes)
	}
	direct := false
	for _, id := range slices.Sorted(maps.Keys(graph)) {
		save, _ := graph[id].(map[string]any)
		if save["class_type"] != "SaveVideo" {
			continue
		}
		inputs, _ := save["inputs"].(map[string]any)
		videoID := mujiangLinkSource(inputs["video"])
		video, _ := graph[videoID].(map[string]any)
		if video["class_type"] != "CreateVideo" {
			return true
		}
		direct = true
		inputs, _ = video["inputs"].(map[string]any)
		if id := mujiangLinkSource(inputs["audio"]); id != "" && graph[id] != nil {
			return true
		}
	}
	return !direct
}

func mujiangLinkSource(link any) string {
	pair, _ := link.([]any)
	if len(pair) != 2 {
		return ""
	}
	id, _ := pair[0].(string)
	return id
}

func mujiangEditorAudio(graph map[string]any, nodes []any) bool {
	// Imported editor graphs may require the ComfyUI node catalog to expand
	// subgraphs and bypass nodes. Only downgrade a directly observable export.
	sources := map[string]string{}
	links, _ := graph["links"].([]any)
	for _, raw := range links {
		switch link := raw.(type) {
		case []any:
			if len(link) >= 3 {
				sources[fmt.Sprint(link[0])] = fmt.Sprint(link[1])
			}
		case map[string]any:
			sources[fmt.Sprint(link["id"])] = fmt.Sprint(link["origin_id"])
		}
	}
	byID := map[string]map[string]any{}
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		byID[fmt.Sprint(node["id"])] = node
	}
	direct := false
	for _, save := range byID {
		if save["type"] != "SaveVideo" || save["mode"] == 2.0 || save["mode"] == 4.0 {
			continue
		}
		video := byID[sources[fmt.Sprint(mujiangInputLink(save, "video"))]]
		if video["type"] != "CreateVideo" || video["mode"] == 4.0 {
			return true
		}
		direct = true
		if source := mujiangInputLink(video, "audio"); source != nil && byID[sources[fmt.Sprint(source)]] != nil {
			return true
		}
	}
	return !direct
}

func mujiangInputLink(node map[string]any, name string) any {
	inputs, _ := node["inputs"].([]any)
	for _, raw := range inputs {
		input, _ := raw.(map[string]any)
		if input["name"] == name {
			return input["link"]
		}
	}
	return nil
}

func restrictMujiangAudioToWorkflow(config map[string]any) {
	comfy, _ := config["comfyUI"].(map[string]any)
	workflows, _ := comfy["workflows"].([]any)
	silent := map[string]bool{}
	for _, wf := range MujiangWorkflows(workflows) {
		id, _ := wf["workflowId"].(string)
		if mujiangWorkflowCapability(id) == "video" {
			silent[id] = !mujiangWorkflowHasAudio(wf["workflowJson"])
		}
	}
	channels, _ := config["channels"].([]any)
	for _, raw := range channels {
		channel, _ := raw.(map[string]any)
		if channel["id"] != MujiangComfyUIChannelID || channel["interfaceType"] != MujiangComfyUIChannelID {
			continue
		}
		profiles, _ := channel["modelProfiles"].([]any)
		for _, entry := range profiles {
			profile, _ := entry.(map[string]any)
			id, _ := profile["model"].(string)
			if !silent[id] || profile["protocol"] != MujiangComfyUIChannelID || profile["capability"] != "video" {
				continue
			}
			cap, _ := profile["capabilityConfig"].(map[string]any)
			video, _ := cap["video"].(map[string]any)
			audio, _ := video["generateAudio"].(map[string]any)
			if audio["supported"] == true && audio["default"] == true && profile["capabilitySource"] != "user" {
				video["generateAudio"] = map[string]any{"supported": false, "default": false}
			}
		}
	}
}
