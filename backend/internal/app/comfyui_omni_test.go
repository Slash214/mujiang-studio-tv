package app

import (
	"encoding/json"
	"os"
	"strconv"
	"testing"

	"infinite-canvas/backend/internal/provider/workflow"
)

func omniFixture(t *testing.T) (map[string]interface{}, []WorkflowField) {
	t.Helper()
	raw, err := os.ReadFile("../../../fixtures/workflows/fasth3-omni-r2v-8step.json")
	if err != nil {
		t.Fatal(err)
	}
	var graph map[string]interface{}
	if err := json.Unmarshal(raw, &graph); err != nil {
		t.Fatal(err)
	}
	fields := []WorkflowField{{NodeID: "136", FieldName: "prompt", Source: "prompt", Required: true}}
	for _, group := range []struct {
		base, count  int
		name, source string
	}{{200, 9, "image", "referenceImage"}, {220, 3, "video", "referenceVideo"}, {230, 3, "audio", "referenceAudio"}} {
		for i := 0; i < group.count; i++ {
			fields = append(fields, WorkflowField{NodeID: strconv.Itoa(group.base + i), FieldName: group.name, Source: group.source, SourceIndex: i})
		}
	}
	return graph, fields
}

func TestComfyUIOmniPartialReferencesPreserveTemplateAndPrompt(t *testing.T) {
	original, fields := omniFixture(t)
	graph := cloneWorkflowJSON(original)
	input := canvasGenerationInput{Prompt: "Use <Picture 1> face, <Video 1> action and <Audio 1> voice.", ReferenceImages: []providerMedia{{ID: "i"}}, ReferenceVideos: []providerMedia{{ID: "v"}}, ReferenceAudios: []providerMedia{{ID: "a"}}}
	trimmed, err := prepareComfyUIOmniReferences(graph, fields, input)
	if err != nil {
		t.Fatal(err)
	}
	if len(trimmed) != 4 || len(original) != 35 || len(graph) != 23 {
		t.Fatalf("unexpected slot counts: %d %d %d", len(trimmed), len(original), len(graph))
	}
	if err := validateComfyUILocalMediaInputs(trimmed, graph, input); err != nil {
		t.Fatal(err)
	}
	nodes, err := workflow.NodeInfo(trimmed, map[string]string{"i": "face.png", "v": "action.mp4", "a": "voice.wav"}, workflow.Input{Prompt: input.Prompt, ReferenceImages: workflowMediaList(input.ReferenceImages), ReferenceVideos: workflowMediaList(input.ReferenceVideos), ReferenceAudios: workflowMediaList(input.ReferenceAudios)}, graph)
	if err != nil {
		t.Fatal(err)
	}
	if err := applyComfyUILocalNodeOverrides(graph, nodes); err != nil {
		t.Fatal(err)
	}
	if graph["136"].(map[string]interface{})["inputs"].(map[string]interface{})["prompt"] != input.Prompt {
		t.Fatal("prompt was rewritten")
	}
	for _, id := range []string{"201", "221", "231"} {
		if graph[id] != nil {
			t.Fatal("unused loader survived")
		}
	}
	for _, id := range []string{"200", "220", "230"} {
		if graph[id] == nil {
			t.Fatal("active loader removed")
		}
	}
}

func TestComfyUIOmniReferenceLimits(t *testing.T) {
	for _, tc := range []struct {
		i, v, a int
		fail    bool
	}{{1, 0, 0, false}, {0, 1, 0, false}, {9, 0, 3, false}, {9, 3, 0, false}, {6, 3, 3, false}, {9, 1, 3, true}, {10, 0, 0, true}, {0, 4, 0, true}, {1, 0, 4, true}, {0, 0, 1, true}, {0, 0, 0, true}} {
		graph, fields := omniFixture(t)
		_, err := prepareComfyUIOmniReferences(graph, fields, canvasGenerationInput{ReferenceImages: make([]providerMedia, tc.i), ReferenceVideos: make([]providerMedia, tc.v), ReferenceAudios: make([]providerMedia, tc.a)})
		if (err != nil) != tc.fail {
			t.Fatalf("%+v: %v", tc, err)
		}
	}
}

func TestComfyUIOmniRefusesOtherConsumersAndStaleExamples(t *testing.T) {
	graph, fields := omniFixture(t)
	graph["other"] = map[string]interface{}{"class_type": "SaveImage", "inputs": map[string]interface{}{"images": []interface{}{"201", float64(0)}}}
	if _, err := prepareComfyUIOmniReferences(graph, fields, canvasGenerationInput{ReferenceImages: make([]providerMedia, 1)}); err == nil {
		t.Fatal("unsafe consumer not rejected")
	}
	graph, fields = omniFixture(t)
	graph["201"].(map[string]interface{})["inputs"].(map[string]interface{})["image"] = "example.png"
	if _, err := prepareComfyUIOmniReferences(graph, fields, canvasGenerationInput{ReferenceImages: make([]providerMedia, 1)}); err == nil {
		t.Fatal("stale example not rejected")
	}
}
