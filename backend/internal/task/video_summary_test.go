package task

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestCompletedVideoParametersSurvivePublicRead(t *testing.T) {
	raw := `{"mode":"video","config":{"model":"configured","size":"16:9","apiKey":"secret"},"referenceImages":[{},{}],"referenceAudios":[{}],"videoParameters":{"model":"ignored","audioCount":7}}`
	first := PublicTaskInputJSON(raw)
	second := PublicTaskInputJSON(first)
	if second != first || strings.Contains(first, "secret") {
		t.Fatal("public task input changed on read")
	}
	var parsed struct {
		VideoParameters struct {
			Model                  string
			AudioCount, ImageCount int
		}
	}
	if err := json.Unmarshal([]byte(second), &parsed); err != nil {
		t.Fatal(err)
	}
	p := parsed.VideoParameters
	if p.Model != "configured" || p.AudioCount != 1 || p.ImageCount != 2 {
		t.Fatalf("public summary: %+v", p)
	}
	if strings.Contains(PublicTaskInputJSON(`{"mode":"video","videoParameters":{"apiKey":"secret","imageCount":-1}}`), "secret") {
		t.Fatal("unexpected summary field exposed")
	}
}
