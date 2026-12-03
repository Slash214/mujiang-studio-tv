package app

import (
	"bytes"
	"encoding/json"
	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	localproject "infinite-canvas/backend/internal/project"
	"os/exec"
	"testing"
)

func TestAudioAdmissionDeliversBoundAndDirectVoicesToProvider(t *testing.T) {
	svc, canvasID, _ := newAssistantTurnService(t)
	const user = "local"
	config := []byte(`{"channels":[{"id":"mujiang-elevenlabs","enabled":true,"interfaceType":"mujiang-elevenlabs","baseUrl":"https://api.elevenlabs.io","apiKey":"fixture","models":["eleven_v4"],"modelProfiles":[{"model":"eleven_v4","capability":"audio","protocol":"mujiang-elevenlabs"}]}]}`)
	if err := svc.SaveLocalModelConfig(config); err != nil {
		t.Fatal(err)
	}
	project, err := svc.projectDomain().CreateProject(user, localproject.CreateProjectRequest{Name: "test"})
	if err != nil {
		t.Fatal(err)
	}
	character, err := svc.projectDomain().CreateProjectCharacter(user, project.ID, localproject.CreateProjectCharacterRequest{Name: "character"})
	if err != nil {
		t.Fatal(err)
	}
	for id, key := range map[string]string{"character-profile": "aaaaaaaaaaaaaaaaaaaa", "direct-profile": "bbbbbbbbbbbbbbbbbbbb"} {
		if err := svc.repo.CreateVoiceProfile(&model.VoiceProfile{ID: id, UserID: user, Name: id, Provider: "mujiang-elevenlabs", VoiceKey: key, Language: "zh", Status: "active"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.projectDomain().BindProjectCharacterVoice(user, project.ID, character.Asset.ID, localproject.BindCharacterVoiceRequest{VoiceProfileID: "character-profile"}); err != nil {
		t.Fatal(err)
	}
	canvas, err := svc.repo.CanvasProjectForUser(user, canvasID)
	if err != nil {
		t.Fatal(err)
	}
	doc := map[string]any{"nodes": []any{map[string]any{"id": "card", "type": "image", "metadata": map[string]any{"workflowKind": "character", "characterAssetId": character.Asset.ID}}, map[string]any{"id": "linked", "type": "audio"}, map[string]any{"id": "unlinked", "type": "audio"}}, "connections": []any{map[string]any{"fromNodeId": "card", "toNodeId": "linked"}}}
	raw, _ := json.Marshal(doc)
	canvas.PayloadJSON = string(raw)
	canvas.ProjectID = project.ID
	if err := svc.repo.UpsertCanvasProject(canvas); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ node, voice, lang string }{{"linked", "aaaaaaaaaaaaaaaaaaaa", "en"}, {"unlinked", "bbbbbbbbbbbbbbbbbbbb", "ja"}} {
		t.Run(tc.node, func(t *testing.T) {
			request := CreateTaskRequest{ProjectID: canvasID, Type: "canvas_audio", Prompt: "fixture", Input: map[string]any{"mode": "audio", "prompt": "fixture", "metadata": map[string]any{"nodeId": tc.node, "voiceProfileId": "direct-profile", "voiceLanguage": tc.lang}}}
			task, err := svc.CreateTask(user, request)
			if err != nil {
				t.Fatal(err)
			}
			saved, err := svc.repo.TaskForUser(user, task.ID)
			if err != nil {
				t.Fatal(err)
			}
			ready, err := svc.decryptTaskInputJSON(saved.InputJSON)
			if err != nil {
				t.Fatal(err)
			}
			var input generation.Input
			if err := json.Unmarshal([]byte(ready), &input); err != nil {
				t.Fatal(err)
			}
			req := generation.ProtocolRequestFromInput(input)
			if req.Extra["audioVoice"] != tc.voice || req.ProviderOptions["mujiang-elevenlabs"]["language_code"] != tc.lang || req.Model != "eleven_v4" {
				t.Fatal("admitted request changed voice, language or model")
			}
			node, err := exec.LookPath("node")
			if err != nil {
				t.Skip("Node required for provider wire assertion")
			}
			// Stub fetch before the shipped provider runs: no external endpoint or speech generation is contacted.
			script := `import {submit} from "../../../plugins/mujiang-elevenlabs/provider.mjs";
 let input="";for await(const chunk of process.stdin)input+=chunk;
 globalThis.fetch=async(url,opts)=>{console.log(JSON.stringify({path:new URL(url).pathname,body:JSON.parse(opts.body)}));return new Response("",{status:400})};
 await submit(JSON.parse(input),{config:{baseUrl:"https://api.elevenlabs.io",apiKey:"fixture"}});`
			encoded, _ := json.Marshal(req)
			cmd := exec.Command(node, "--input-type=module", "-e", script)
			cmd.Stdin = bytes.NewReader(encoded)
			out, err := cmd.Output()
			if err != nil {
				t.Fatal(err)
			}
			var wire struct {
				Path string
				Body struct {
					Language string `json:"language_code"`
					Model    string `json:"model_id"`
				}
			}
			if err := json.Unmarshal(out, &wire); err != nil {
				t.Fatal(err)
			}
			if wire.Path != "/v1/text-to-speech/"+tc.voice || wire.Body.Language != tc.lang || wire.Body.Model != "eleven_v4" {
				t.Fatal("provider wire differs from admitted intent")
			}
		})
	}
}
