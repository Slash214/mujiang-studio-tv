package workspace

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestMujiangComfyUIChannelUsesSavedVideoPresets(t *testing.T) {
	comfy := map[string]any{
		"enabled": true, "baseUrl": "http://localhost:9123",
		"workflows": []any{
			map[string]any{"workflowId": "T2V-文生视频", "title": "我的视频"},
			map[string]any{"workflowId": "fasth3-omni-r2v-8step"},
			map[string]any{"workflowId": "IV2-图生视频", "capability": "image"},
			map[string]any{"workflowId": "IV2-图生视频", "capability": "video"},
			map[string]any{"workflowId": "T2V-文生视频"},
			map[string]any{"workflowId": "全能 H3 · T8", "usageSlot": "video_i2v"},
			map[string]any{"workflowId": "FL2V-首尾帧生视频", "usageSlot": "video_fl2v"},
			map[string]any{"workflowId": "another"},
		},
	}
	config := map[string]any{"comfyUI": comfy}
	channel := MujiangComfyUIChannel(config)
	want := []any{"T2V-文生视频", "fasth3-omni-r2v-8step", "IV2-图生视频", "全能 H3 · T8", "FL2V-首尾帧生视频"}
	if !reflect.DeepEqual(channel["models"], want) || channel["interfaceType"] != MujiangComfyUIChannelID ||
		channel["id"] != MujiangComfyUIChannelID || channel["baseUrl"] != comfy["baseUrl"] {
		t.Fatal("wrong channel or model identifiers")
	}
	profiles := channel["modelProfiles"].([]any)
	for i, raw := range profiles {
		item := raw.(map[string]any)
		if item["authType"] != "none" || item["capability"] != "video" || item["model"] != want[i] ||
			item["protocol"] != MujiangComfyUIChannelID {
			t.Fatal("video profile cannot be selected without a credential")
		}
	}
	if profiles[0].(map[string]any)["displayName"] != "我的视频" {
		t.Fatal("lost saved workflow title")
	}
	comfy["enabled"] = false
	if MujiangComfyUIChannel(config) != nil {
		t.Fatal("published disabled config")
	}
	comfy["enabled"] = true
	comfy["workflows"] = []any{map[string]any{"workflowId": "another"}}
	if MujiangComfyUIChannel(config) != nil {
		t.Fatal("published an unsaved preset")
	}
}

func TestMujiangComfyUIChannelKeepsExistingChannel(t *testing.T) {
	custom := map[string]any{
		"id": MujiangComfyUIChannelID, "enabled": false, "models": []any{"private"},
		"baseUrl": "http://custom.invalid", "extension": []any{"kept"},
	}
	config := map[string]any{
		"channels": []any{custom},
		"comfyUI": map[string]any{
			"enabled": true, "baseUrl": "http://localhost:9123",
			"workflows": []any{map[string]any{"workflowId": "IV2-图生视频"}},
		},
	}
	before, err := cloneMap(config)
	if err != nil {
		t.Fatal(err)
	}
	provisionMujiangComfyUIChannel(config, nil)
	if !reflect.DeepEqual(config, before) {
		t.Fatal("existing fixed-ID channel was modified")
	}
}

func TestMujiangComfyUIChannelSaveAndRollback(t *testing.T) {
	store, err := NewProviderConfig(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	config := map[string]any{"comfyUI": map[string]any{
		"enabled": true, "baseUrl": "http://localhost:9123",
		"workflows": []any{map[string]any{"workflowId": "IV2-图生视频"}},
	}}
	save := func(expected, want int64) {
		t.Helper()
		body, err := json.Marshal(config)
		if err != nil {
			t.Fatal(err)
		}
		revision, err := store.SaveLocalModelConfigRevision(body, expected)
		if err != nil || revision != want {
			t.Fatalf("save revision=%d want=%d err=%v", revision, want, err)
		}
	}
	save(0, 1)
	effective, _, err := store.LoadEffectiveModelConfig()
	if err != nil || effective.Revision != 1 {
		t.Fatal("could not read first saved revision", err)
	}
	channel := requireEffectiveChannel(t, effective, MujiangComfyUIChannelID)
	config["channels"] = []any{channel}
	save(1, 1)
	channel["modelProfiles"].([]any)[0].(map[string]any)["capabilityConfig"] = map[string]any{"custom": true}
	channel["name"] = "My channel"
	channel["extensionField"] = true
	config["comfyUI"].(map[string]any)["workflows"] = []any{
		map[string]any{"workflowId": "IV2-图生视频"}, map[string]any{"workflowId": "T2V-文生视频"},
	}
	save(1, 2)
	effective, _, err = store.LoadEffectiveModelConfig()
	if err != nil {
		t.Fatal(err)
	}
	channel = requireEffectiveChannel(t, effective, MujiangComfyUIChannelID)
	if profiles := channel["modelProfiles"].([]any); len(profiles) != 2 || profiles[0].(map[string]any)["capabilityConfig"].(map[string]any)["custom"] != true {
		t.Fatal("workflow save lost enriched profile")
	}
	if len(channel["models"].([]any)) != 2 || channel["name"] != "My channel" || channel["extensionField"] != true {
		t.Fatal("incremental workflow save lost model or channel settings")
	}
	delete(config, "channels")
	save(2, 3)
	save(3, 3)
	effective, _, err = store.LoadEffectiveModelConfig()
	if err != nil || effective.Revision != 3 {
		t.Fatal("rollback read failed", err)
	}
	for _, raw := range effective.Config["channels"].([]any) {
		if raw.(map[string]any)["id"] == MujiangComfyUIChannelID {
			t.Fatal("channel reappeared after rollback")
		}
	}
}

func TestMujiangEditorExportAudio(t *testing.T) {
	var graph map[string]any
	err := json.Unmarshal([]byte(`{"nodes":[
        {"id":1,"type":"MiniMaxH3Director"},
        {"id":2,"type":"CreateVideo","inputs":[{"name":"audio","link":8}]},
        {"id":3,"type":"SaveVideo","inputs":[{"name":"video","link":9}]},
        {"id":4,"type":"CreateVideo","inputs":[{"name":"audio","link":8}]}],
        "links":[[8,1,1,2,0,"AUDIO"],{"id":9,"origin_id":2,"origin_slot":0}]}`), &graph)
	if err != nil {
		t.Fatal(err)
	}
	if !mujiangWorkflowHasAudio(graph) {
		t.Fatal("linked export should support audio")
	}
	create := graph["nodes"].([]any)[1].(map[string]any)
	create["inputs"] = []any{}
	if mujiangWorkflowHasAudio(graph) {
		t.Fatal("unselected audio branch should not enable audio")
	}
}

func TestMujiangAudioUsesFirstEligibleVideoWorkflow(t *testing.T) {
	const linked = `{"save":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{"audio":["a",0]}},"a":{"class_type":"Audio"}}`
	const silent = `{"save":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{}}}`
	for _, tc := range []struct {
		name, graph string
		audible     bool
	}{
		{"string with linked audio", linked, true},
		{"string with direct silent output", silent, false},
		{"no SaveVideo", `{"v":{"class_type":"CreateVideo","inputs":{}}}`, true},
		{"indirect SaveVideo", `{"save":{"class_type":"SaveVideo","inputs":{"video":["unknown",0]}}}`, true},
		{"direct silent and indirect exports", `{"a":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{}},"z":{"class_type":"SaveVideo","inputs":{"video":["unknown",0]}}}`, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const id = "IV2-图生视频"
			wf := func(cap, graph string) any {
				return map[string]any{"workflowId": id, "capability": cap, "workflowJson": graph}
			}
			config := map[string]any{"comfyUI": map[string]any{"enabled": true, "baseUrl": "http://fixture.invalid", "workflows": []any{wf("image", silent), wf("video", tc.graph), wf("video", linked), wf("image", silent)}}}
			ch := MujiangComfyUIChannel(config)
			config["channels"] = []any{ch}
			profile := ch["modelProfiles"].([]any)[0].(map[string]any)
			video := map[string]any{"generateAudio": map[string]any{"supported": true, "default": true}}
			profile["capabilityConfig"] = map[string]any{"video": video}
			restrictMujiangAudioToWorkflow(config)
			want := map[string]any{"supported": tc.audible, "default": tc.audible}
			if !reflect.DeepEqual(video["generateAudio"], want) {
				t.Fatalf("got %v; want %v", video["generateAudio"], want)
			}
		})
	}
}

func TestMujiangComfyUIImageWorkflows(t *testing.T) {
	ids := []string{"h3-image-t2i", "h3-image-edit", "moss-image-t2i-bbox"}
	workflows := []any{map[string]any{"workflowId": ids[0], "capability": "video"}}
	for _, id := range ids {
		workflows = append(workflows, map[string]any{"workflowId": id, "capability": "image"})
	}
	channel := MujiangComfyUIChannel(map[string]any{"comfyUI": map[string]any{"enabled": true, "baseUrl": "http://localhost:8188", "workflows": workflows}})
	profiles := channel["modelProfiles"].([]any)
	if len(profiles) != len(ids) {
		t.Fatalf("profiles = %v", profiles)
	}
	for i, raw := range profiles {
		profile := raw.(map[string]any)
		if profile["model"] != ids[i] || profile["capability"] != "image" {
			t.Fatalf("profile = %v", profile)
		}
	}
}

func TestNewImageWorkflowAddedToCustomizedManagedProfiles(t *testing.T) {
	makeConfig := func(withImage bool) map[string]any {
		workflows := []any{map[string]any{"workflowId": "IV2-图生视频"}}
		if withImage {
			workflows = append(workflows, map[string]any{"workflowId": "h3-image-t2i", "capability": "image"})
		}
		return map[string]any{"comfyUI": map[string]any{"enabled": true, "baseUrl": "http://localhost:8188", "workflows": workflows}}
	}
	previous, incoming := makeConfig(false), makeConfig(true)
	generated := MujiangComfyUIChannel(previous)
	generated["modelProfiles"].([]any)[0].(map[string]any)["displayName"] = "我的图生视频"
	incoming["channels"] = []any{generated}
	provisionMujiangComfyUIChannel(incoming, previous)
	profiles := generated["modelProfiles"].([]any)
	if len(profiles) != 2 || profiles[1].(map[string]any)["model"] != "h3-image-t2i" ||
		profiles[0].(map[string]any)["displayName"] != "我的图生视频" {
		t.Fatal("new workflow missing or old customization overwritten")
	}
}
