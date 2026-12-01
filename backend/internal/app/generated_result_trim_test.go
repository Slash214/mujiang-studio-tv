package app

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/gif"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"

	"infinite-canvas/backend/internal/model"
)

func TestGenerationResultTrimPersistence(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	frame := image.NewPaletted(image.Rect(0, 0, 24, 16), color.Palette{
		color.Black, color.RGBA{R: 150, G: 70, B: 41, A: 255}, color.White,
	})
	for y := 2; y < 14; y++ {
		for x := 3; x < 21; x++ {
			frame.SetColorIndex(x, y, 1)
			if x == y {
				frame.SetColorIndex(x, y, 2)
			}
		}
	}
	var source bytes.Buffer
	if err := gif.Encode(&source, frame, nil); err != nil {
		t.Fatal(err)
	}
	dataURL := "data:image/gif;base64," + base64.StdEncoding.EncodeToString(source.Bytes())
	var gets atomic.Int32
	cdn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gets.Add(1)
		w.Header().Set("Content-Type", "image/gif")
		w.Write(source.Bytes())
	}))
	defer cdn.Close()
	dataDir := t.TempDir()
	svc, db := newGenerationDeliveryMediaService(t, filepath.Join(t.TempDir(), "trim.db"), dataDir)
	defer closeDB(t, db)
	task := model.Task{ID: "trim-result", UserID: "user-1", Type: "canvas_image", Status: model.TaskStatusSucceeded}
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	check := func(res *model.Resource, trimmed bool) {
		t.Helper()
		raw, err := os.ReadFile(filepath.Join(dataDir, "resources", filepath.FromSlash(res.ObjectKey)))
		if err != nil {
			t.Fatal(err)
		}
		expectedFormat := "png"
		if !trimmed {
			expectedFormat = "gif"
		}
		if int64(len(raw)) != res.Size || res.MimeType != "image/"+expectedFormat || filepath.Ext(res.ObjectKey) != "."+expectedFormat {
			t.Fatalf("wrong persisted metadata: %#v", res)
		}
		if !trimmed {
			if !bytes.Equal(raw, source.Bytes()) {
				t.Fatal("auxiliary image bytes changed")
			}
			return
		}
		output, err := png.Decode(bytes.NewReader(raw))
		if err != nil {
			t.Fatal(err)
		}
		if res.Width != 18 || res.Height != 12 || output.Bounds() != image.Rect(0, 0, 18, 12) {
			t.Fatalf("persisted dimensions = %dx%d, file = %v", res.Width, res.Height, output.Bounds())
		}
		for y := 0; y < 12; y++ {
			for x := 0; x < 18; x++ {
				if color.RGBAModel.Convert(output.At(x, y)) != color.RGBAModel.Convert(frame.At(x+3, y+2)) {
					t.Fatalf("pixel mismatch at %d,%d", x, y)
				}
			}
		}
	}
	result := map[string]interface{}{
		"images": []map[string]interface{}{{"dataUrl": dataURL, "width": 24, "height": 16}},
		"video":  map[string]interface{}{"coverUrl": dataURL},
	}
	var imageID string
	for attempt := 0; attempt < 2; attempt++ {
		stored, err := svc.persistTaskGeneratedMediaResult(task, result)
		if err != nil {
			t.Fatal(err)
		}
		item := stored["images"].([]interface{})[0].(map[string]interface{})
		id := stringField(item, "resourceId")
		if (attempt > 0 && id != imageID) || item["storageKey"] != "resource:"+id || item["width"] != 18 || item["height"] != 12 {
			t.Fatalf("wrong canonical inline result: %#v", item)
		}
		imageID = id
		res, err := svc.Resource(task.UserID, id)
		if err != nil {
			t.Fatal(err)
		}
		check(res, true)
		cover, err := svc.Resource(task.UserID, stringField(stored["video"].(map[string]interface{}), "resourceId"))
		if err != nil {
			t.Fatal(err)
		}
		check(cover, false)
	}
	adapter := generationDeliveryMediaAdapter{service: svc}
	for idx, url := range []string{cdn.URL + "/image.gif", dataURL} {
		identity := task.ID + ":" + strconv.Itoa(idx)
		first, err := adapter.PersistRemoteArtifact(task.UserID, "image", url, identity)
		if err != nil {
			t.Fatal(err)
		}
		check(first, true)
		again, err := adapter.PersistRemoteArtifact(task.UserID, "image", url, identity)
		if err != nil || again.ID != first.ID {
			t.Fatalf("replay changed identity: %v", err)
		}
	}
	if gets.Load() != 1 {
		t.Fatalf("downloads=%d, want one", gets.Load())
	}
}
