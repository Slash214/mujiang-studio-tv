package bootstrap

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/pluginhost"
	"infinite-canvas/backend/internal/workspace"
)

func TestMujiangVideoDurationTaskSubmission(t *testing.T) {
	root, err := filepath.Abs("../../../plugin-packages")
	if err != nil {
		t.Fatal(err)
	}
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", root)
	t.Cleanup(pluginhost.UseCommandForTesting(node, filepath.Join(filepath.Dir(root), "agent-host", "plugin-host.mjs")))
	frames := make(chan int, 1)
	audioLinks := make(chan json.RawMessage, 1)
	comfy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/object_info":
			fmt.Fprint(w, `{"ImageScale":{}}`)
		case "/api/prompt":
			var req struct {
				Prompt map[string]struct {
					Inputs struct {
						Frames int             `json:"total_frames"`
						Audio  json.RawMessage `json:"audio"`
					}
				}
			}
			if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
				t.Error(err)
				return
			}
			frames <- req.Prompt["1"].Inputs.Frames
			audioLinks <- req.Prompt["2"].Inputs.Audio
			// End the fixture after capturing the compiled graph, without executing it.
			http.Error(w, `{"error":"fixture complete"}`, 400)
		default:
			t.Errorf("unexpected upstream path %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer comfy.Close()
	h := newDesktopHarness(t)
	store, err := workspace.NewProviderConfig(h.dataDir)
	if err != nil {
		t.Fatal(err)
	}
	const model = "T2V-文生视频"
	const id = workspace.MujiangComfyUIChannelID
	const workflow = `{"1":{"class_type":"MiniMaxH3Director","inputs":{"task_type":"t2v","timeline_data":"{\"segments\":[{}]}"}},"2":{"class_type":"CreateVideo","inputs":{"images":["1",0],"audio":["1",1]}},"3":{"class_type":"SaveVideo","inputs":{"video":["2",0]}}}`
	const legacyDuration = `{"selection":"range","continuous":true,"min":5.166666666666667,"max":15.083333333333334,"step":0.041666666666666664,"default":8}`
	config := fmt.Sprintf(`{
        "comfyUI":{"enabled":true,"baseUrl":%[1]q,"workflows":[
            {"workflowId":%[2]q,"usageSlot":"video_t2v","workflowJson":%[3]s}]},
        "channels":[{"id":%[4]q,"interfaceType":%[4]q,"baseUrl":%[1]q,"models":[%[2]q],
            "modelProfiles":[{"model":%[2]q,"capability":"video","protocol":%[4]q,
            "capabilityConfig":{"version":1,"video":{"duration":%[5]s,
                "operations":["text_to_video"],"defaultOperation":"text_to_video","references":{},
                "ratios":["16:9"],"defaultRatio":"16:9","resolutions":["720p"],"defaultResolution":"720p"}}}]}]
    }`, comfy.URL, model, workflow, id, legacyDuration)
	if err := store.SaveLocalModelConfig([]byte(config)); err != nil {
		t.Fatal(err)
	}
	submit := func(seconds string, upgraded bool) *httptest.ResponseRecorder {
		cfg, _, err := store.ReadRedactedStoredModelConfig()
		if err != nil {
			t.Fatal(err)
		}
		profile := cfg["channels"].([]any)[0].(map[string]any)["modelProfiles"].([]any)[0].(map[string]any)
		caps, err := json.Marshal(profile["capabilityConfig"])
		if err != nil {
			t.Fatal(err)
		}
		// Local channel task admission decodes the typed profile. Also verify the
		// catalog parameter validator directly for profiles that decode.
		var profileConfig modelcatalog.ModelCapabilityConfig
		if upgraded {
			if err := json.Unmarshal(caps, &profileConfig); err != nil {
				t.Fatal(err)
			}
			input := modelcatalog.TaskInput{Mode: "video", Prompt: "fixture", Config: modelcatalog.TaskConfig{Model: model, VideoSeconds: seconds, Size: "16:9", VQuality: "720p"}}
			if err := modelcatalog.ValidateVideoTaskParameters(profileConfig.Video, input); err != nil {
				t.Fatal(err)
			}
			input.Config.VideoSeconds = "16.5"
			if err := modelcatalog.ValidateVideoTaskParameters(profileConfig.Video, input); err == nil {
				t.Fatal("catalog accepted out-of-range duration")
			}
		}
		body := fmt.Sprintf(`{"type":"canvas_video","prompt":"fixture","input":{"mode":"video","prompt":"fixture","config":{"baseUrl":%q,"interfaceType":%q,"model":%q,"size":"16:9","vquality":"720p","videoSeconds":%q,"capabilityConfig":%s}}}`, comfy.URL, id, model, seconds, caps)
		return h.desktopUI("POST", "/tasks", body)
	}
	bad := submit("5.875", false)
	_, reason := decodeEnvelope(t, bad)
	if bad.Code != 400 || reason != "invalid_argument" {
		t.Fatalf("old catalog status=%d: %s", bad.Code, bad.Body.String())
	}
	restartOpsAcceptanceRuntime(t, h)
	for _, tc := range []struct {
		seconds string
		frames  int
	}{{"5.875", 141}, {"6.5833", 158}, {"15.0833", 362}} {
		res := submit(tc.seconds, true)
		if res.Code/100 != 2 {
			t.Fatalf("POST %s: %d %s", tc.seconds, res.Code, res.Body.String())
		}
		workerErr := h.rt.service.ProcessNextTask()
		select {
		case got := <-frames:
			if link := <-audioLinks; string(link) != `["1",1]` {
				t.Fatalf("missing default audio link: %s", link)
			}
			t.Logf("POST /api/tasks %s s: HTTP %d, graph %d frames", tc.seconds, res.Code, got)
			if got != tc.frames {
				t.Fatalf("%s s: got %d frames, want %d", tc.seconds, got, tc.frames)
			}
		default:
			data, _ := decodeEnvelope(t, res)
			details := h.desktopUI("GET", fmt.Sprintf("/tasks/%v", data["id"]), "")
			t.Fatalf("plugin never received %s: %v, %s", tc.seconds, workerErr, details.Body.String())
		}
	}

	t.Run("fresh canvas node audio", func(t *testing.T) {
		web := filepath.Join(filepath.Dir(root), "web")
		if _, err := os.Stat(filepath.Join(web, "node_modules", "zustand")); os.IsNotExist(err) {
			t.Skip("install web dependencies to run canvas client")
		}
		script, err := os.ReadFile("testdata/mujiang-audio-client.ts")
		if err != nil {
			t.Fatal(err)
		}
		saved := h.desktopUI("GET", "/workspace/model-config", "")
		if saved.Code != 200 {
			t.Fatal(saved.Body.String())
		}
		cfg, _ := decodeEnvelope(t, saved)
		data, err := json.Marshal(cfg["config"])
		if err != nil {
			t.Fatal(err)
		}
		cmd := exec.Command("bun", "-e", string(script))
		cmd.Dir = web
		cmd.Stdin = bytes.NewReader(data)
		raw, err := cmd.Output()
		if err != nil {
			if e, ok := err.(*exec.ExitError); ok {
				t.Log(string(e.Stderr))
			}
			t.Fatal(err)
		}
		var requests []json.RawMessage
		if err := json.Unmarshal(raw, &requests); err != nil || len(requests) != 2 {
			t.Fatalf("canvas requests: %s, %v", raw, err)
		}
		for i, body := range requests {
			res := h.desktopUI("POST", "/tasks", string(body))
			if res.Code != 200 {
				t.Fatalf("task admission: %d %s", res.Code, res.Body.String())
			}
			workerErr := h.rt.service.ProcessNextTask()
			select {
			case link := <-audioLinks:
				<-frames
				if (i == 0 && string(link) != `["1",1]`) || (i == 1 && link != nil) {
					t.Fatalf("request %d: audio=%s", i, link)
				}
				t.Logf("canvas request %d: HTTP %d, audio=%s", i, res.Code, link)
			default:
				t.Fatalf("missing plugin graph: %v", workerErr)
			}
		}
	})
}
