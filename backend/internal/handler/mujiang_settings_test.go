package handler

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestMujiangSettingsSaveKeepsSilentWorkflowUnsupported(t *testing.T) {
	const path = "/api/workspace/model-config"
	const config = `{"comfyUI":{"enabled":true,"baseUrl":"http://fixture.invalid","workflows":[{
        "workflowId":"T2V-文生视频","workflowJson":{"save":{"class_type":"SaveVideo","inputs":{"video":["v",0]}},"v":{"class_type":"CreateVideo","inputs":{}}}
    }]},"channels":[{"id":"mujiang-comfyui","interfaceType":"mujiang-comfyui","modelProfiles":[{
        "model":"T2V-文生视频","capability":"video","protocol":"mujiang-comfyui","capabilityConfig":{"video":{"generateAudio":{"supported":true,"default":true}}}
    }]}]}`
	router, _ := newModelConfigTestRouter(t)
	// The settings form rebuilds the channel with catalog defaults on each save.
	// Repeat its PUT and GET using the acknowledged revision.
	var revision int
	for range 2 {
		body := fmt.Sprintf(`{"expectedRevision":%d,"config":%s}`, revision, config)
		req := httptest.NewRequest(http.MethodPut, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		put := httptest.NewRecorder()
		router.ServeHTTP(put, req)
		if put.Code != http.StatusOK {
			t.Fatal(put.Body.String())
		}
		revision = int(modelConfigResponseData(t, put)["revision"].(float64))
		get := httptest.NewRecorder()
		router.ServeHTTP(get, httptest.NewRequest(http.MethodGet, path, nil))
		if get.Code != http.StatusOK {
			t.Fatal(get.Body.String())
		}
		cfg := modelConfigResponseData(t, get)["config"].(map[string]any)
		var audio map[string]any
		for _, entry := range cfg["channels"].([]any) {
			ch := entry.(map[string]any)
			if ch["id"] != "mujiang-comfyui" {
				continue
			}
			profile := ch["modelProfiles"].([]any)[0].(map[string]any)
			video := profile["capabilityConfig"].(map[string]any)["video"].(map[string]any)
			audio, _ = video["generateAudio"].(map[string]any)
		}
		if audio["supported"] != false || audio["default"] != false {
			t.Fatalf("after save: %v", audio)
		}
	}
}

// The stacked web PR supplies the client fixture for the settings page's save action.
func TestMujiangSettingsPageSavesSilentWorkflow(t *testing.T) {
	web, err := filepath.Abs("../../../web")
	if err != nil {
		t.Fatal(err)
	}
	fixture := filepath.Join("src", "mujiang", "comfyui", "testdata", "save-silent-workflow.ts")
	for _, path := range []string{fixture, filepath.Join("node_modules", "zustand")} {
		if _, err := os.Stat(filepath.Join(web, path)); os.IsNotExist(err) {
			t.Skipf("settings page integration requires %s", path)
		} else if err != nil {
			t.Fatal(err)
		}
	}
	router, _ := newModelConfigTestRouter(t)
	server := httptest.NewServer(router)
	defer server.Close()
	cmd := exec.Command("bun", fixture, server.URL)
	cmd.Dir = web
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("settings page save: %v\n%s", err, output)
	}
}
