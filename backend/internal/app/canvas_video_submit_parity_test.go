package app

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/protocol"
)

// Materialize owned storage references with a deterministic fake resource reader.
// Compare everything delivered to the adapter, including media bodies, IDs and order.
func parityProviderRequest(t *testing.T, raw []byte) protocol.GenerationRequest {
	t.Helper()
	var input generation.Input
	if err := json.Unmarshal(raw, &input); err != nil {
		t.Fatal(err)
	}
	for _, group := range [][]generation.Media{input.ReferenceImages, input.ReferenceVideos, input.ReferenceAudios} {
		for i := range group {
			if group[i].StorageKey == "" {
				t.Fatal("missing resource")
			}
			group[i].DataURL = generation.DataURL("application/octet-stream", []byte(group[i].StorageKey))
		}
	}
	return generation.ProtocolRequestFromInput(input)
}

func TestCanvasSubmitMatchesUIVideoRequests(t *testing.T) {
	svc, r, canvasID, _ := externalGenerationFixture(t)
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	cfg := `{"channels":[{"id":"native","enabled":true,"baseUrl":"https://example.invalid/v1","models":["fasth3-omni-r2v-8step"],"modelProfiles":[{"model":"fasth3-omni-r2v-8step","protocol":"mujiang-comfyui","defaultOptions":{"qualityMode":"fast480","seed":3},"capability":"video","capabilityConfig":{"version":1,"video":{"operations":["reference_to_video"],"references":{"maxImages":9,"maxVideos":3,"maxAudios":3}}}}]}]}`
	check(svc.SaveLocalModelConfig([]byte(cfg)))
	db := svc.Database()
	entities := []any{
		&model.Project{ID: "project", UserID: "local", Name: "project", Status: model.ProjectStatusActive, Revision: 1},
		&model.Asset{ID: "actor", UserID: "local", Kind: "entity", Category: model.AssetCategoryCharacter, Status: model.AssetVersionStatusConfirmed, PrimaryVersionID: "v1", Title: "演员", PayloadJSON: `{"id":"actor","title":"演员","kind":"entity","category":"character","data":{"definition":{}}}`},
		&model.AssetVersion{ID: "v1", AssetID: "actor", Version: 1, Status: model.AssetVersionStatusConfirmed, DefinitionJSON: "{}"},
		&model.ProjectAssetLink{ID: "link", ProjectID: "project", AssetID: "actor"},
		&model.AssetRepresentation{ID: "representation", AssetVersionID: "v1", ResourceID: "sheet", MediaType: "image", Role: "turnaround_sheet"},
		&model.Resource{ID: "sheet", Kind: "image", UserID: "local", Status: "ready", MimeType: "image/png"},
		&model.Resource{ID: "scene", Kind: "image", UserID: "local", Status: "ready", MimeType: "image/png"},
		&model.Resource{ID: "speech", Kind: "audio", UserID: "local", Status: "ready", MimeType: "audio/mpeg", DurationMs: 1200},
		&model.Resource{ID: "voice-sample", Kind: "audio", UserID: "local", Status: "ready", MimeType: "audio/mpeg"},
	}
	for _, entity := range entities {
		check(db.Create(entity).Error)
	}
	_, err := svc.ProjectService().BindProjectCharacterVoice("local", "project", "actor", BindCharacterVoiceRequest{SampleResourceID: "voice-sample", VoiceName: "actor-voice"})
	check(err)
	raw, err := svc.UserCanvasProject("local", canvasID)
	check(err)
	var doc map[string]any
	check(json.Unmarshal(raw, &doc))
	node := func(id, kind string, metadata map[string]any) map[string]any {
		return map[string]any{"id": id, "title": id, "type": kind, "metadata": metadata}
	}
	nodes := []any{node("scene", "image", map[string]any{"storageKey": "resource:scene"}), node("card", "text", map[string]any{"workflowKind": "character", "characterAssetId": "actor"}), node("speech", "audio", map[string]any{"storageKey": "resource:speech", "durationMs": 1200})}
	var edges []any
	for _, id := range []string{"silent", "speaking"} {
		nodes = append(nodes, node(id, "video", map[string]any{"model": "native::fasth3-omni-r2v-8step", "prompt": id, "size": "16:9", "seconds": map[string]string{"silent": "8", "speaking": "6"}[id], "vquality": "720", "videoEditOperation": "reference_to_video", "providerOptions": map[string]any{"mujiang-comfyui": map[string]any{"seed": 12}}}))
		refs := []string{"card", "scene"}
		if id == "speaking" {
			refs = []string{"scene", "card", "speech"}
		}
		for _, ref := range refs {
			edges = append(edges, map[string]any{"id": ref + id, "fromNodeId": ref, "toNodeId": id})
		}
	}
	doc["projectId"], doc["nodes"], doc["connections"] = "project", nodes, edges
	raw, err = json.Marshal(doc)
	check(err)
	_, err = svc.UpsertUserCanvasProject("local", raw)
	check(err)
	check(db.Model(&model.CanvasProject{}).Where("id = ?", canvasID).Update("project_id", "project").Error)
	_, _, revision, _, err := svc.ResolveAssistantGenerationModel("video", "native::fasth3-omni-r2v-8step")
	check(err)
	params, _ := json.Marshal(map[string]any{"canvasId": canvasID, "nodeIds": []string{"silent", "speaking"}, "expectedRevision": canvasRevisionOf(t, svc, canvasID), "expectedModelConfigRevision": revision})
	_, err = r.Execute(operations.Request{Op: "canvas.generation.submit", OpID: "batch", UserID: "local", Caller: operations.ExternalCaller(false), Params: params})
	check(err)
	var fixture map[string]struct {
		Input      json.RawMessage
		References []string
	}
	data, err := os.ReadFile("testdata/canvas-video-ui-requests.json")
	check(err)
	check(json.Unmarshal(data, &fixture))
	var tasks []model.Task
	check(db.Find(&tasks).Error)
	if len(tasks) != 2 {
		t.Fatal(len(tasks))
	}
	for _, task := range tasks {
		var identity struct{ Metadata struct{ NodeID string } }
		check(json.Unmarshal([]byte(task.InputJSON), &identity))
		want := parityProviderRequest(t, fixture[identity.Metadata.NodeID].Input)
		got := parityProviderRequest(t, []byte(task.InputJSON))
		if !reflect.DeepEqual(want, got) {
			t.Errorf("%s provider request mismatch\nUI: %+v\nsubmit: %+v", identity.Metadata.NodeID, want, got)
		}
	}
	raw, err = svc.UserCanvasProject("local", canvasID)
	check(err)
	var canvas struct {
		Nodes []struct {
			ID       string
			Metadata struct{ References []string }
		}
	}
	check(json.Unmarshal(raw, &canvas))
	for _, n := range canvas.Nodes {
		if want, ok := fixture[n.ID]; ok && !reflect.DeepEqual(n.Metadata.References, want.References) {
			t.Errorf("%s persisted refs %v want %v", n.ID, n.Metadata.References, want.References)
		}
	}
}
