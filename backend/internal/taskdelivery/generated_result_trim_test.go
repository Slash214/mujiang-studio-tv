package taskdelivery

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	_ "image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	localtask "infinite-canvas/backend/internal/task"
)

type trimTestMedia struct{ deps localtask.DeliveryMediaDeps }

func (m trimTestMedia) PersistRemoteArtifact(userID, mediaType, url, identity string, trimBorders bool) (*model.Resource, error) {
	return localtask.PersistRemoteGenerationArtifact(m.deps, userID, mediaType, url, identity, time.Minute, trimBorders)
}

func TestGenerationResultTrimPersistence(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	for _, tc := range []struct {
		name    string
		input   string
		night   bool
		trimmed bool
	}{
		{"marked border", `{"metadata":{"trimBorders":true}}`, false, true},
		{"unmarked night scene", `{}`, true, false},
		{"string flag", `{"metadata":{"trimBorders":"true"}}`, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, repo, resources, _, dataDir := newDeletedAssetVisibilityFixture(t)
			conn, err := db.DB()
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = conn.Close() })
			frame := image.NewPaletted(image.Rect(0, 0, 24, 16), color.Palette{color.Black, color.RGBA{R: 150, G: 70, B: 41, A: 255}, color.White})
			for y := range 16 {
				for x := range 24 {
					// The entire upper half is intentional black sky in the unmarked scene.
					if (tc.night && y >= 8) || (!tc.night && image.Pt(x, y).In(image.Rect(3, 2, 21, 14))) {
						frame.SetColorIndex(x, y, 1)
						if x == y {
							frame.SetColorIndex(x, y, 2)
						}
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
				_, _ = w.Write(source.Bytes())
			}))
			defer cdn.Close()
			task := model.Task{ID: "trim-result", UserID: "user-1", Type: "canvas_image", Status: model.TaskStatusSucceeded, InputJSON: tc.input}
			if err := db.Create(&task).Error; err != nil {
				t.Fatal(err)
			}
			maxBytes := func() (int64, error) { return 4 << 20, nil }
			ingestor := NewIngestor(IngestDeps{Store: NewAssetInlineStore(resources), MaxBytes: maxBytes})
			deps := localtask.DeliveryMediaDeps{Repo: repo, DataDir: dataDir, Resources: resources, MaxBytes: maxBytes, AllowHTTPForTest: true,
				DecodeDataURL: DecodeInlineDataURL, DecryptTaskInput: func(raw string) (string, error) { return raw, nil },
				BeginDownload: func(_, _ string, timeout time.Duration) (context.Context, func(error), error) {
					ctx, cancel := context.WithTimeout(context.Background(), timeout)
					return ctx, func(error) { cancel() }, nil
				},
			}
			check := func(id string, trimmed bool) {
				t.Helper()
				res, err := repo.Resource(id)
				if err != nil {
					t.Fatal(err)
				}
				payload, err := os.ReadFile(filepath.Join(dataDir, "resources", filepath.FromSlash(res.ObjectKey)))
				if err != nil {
					t.Fatal(err)
				}
				want := frame.Bounds()
				format := "gif"
				if trimmed {
					want = image.Rect(3, 2, 21, 14)
					format = "png"
				}
				if res.MimeType != "image/"+format || filepath.Ext(res.ObjectKey) != "."+format || res.Size != int64(len(payload)) ||
					res.Width != want.Dx() || res.Height != want.Dy() {
					t.Fatalf("wrong persisted resource: %#v", res)
				}
				if !trimmed && !bytes.Equal(payload, source.Bytes()) {
					t.Fatal("original file bytes changed")
				}
				img, detected, err := image.Decode(bytes.NewReader(payload))
				if err != nil {
					t.Fatal(err)
				}
				if detected != format || img.Bounds().Size() != want.Size() {
					t.Fatalf("stored file is %s %v", detected, img.Bounds())
				}
				for y := range want.Dy() {
					for x := range want.Dx() {
						if color.RGBAModel.Convert(img.At(x, y)) != color.RGBAModel.Convert(frame.At(x+want.Min.X, y+want.Min.Y)) {
							t.Fatalf("pixel mismatch at %d,%d", x, y)
						}
					}
				}
			}
			result := map[string]interface{}{"images": []map[string]interface{}{{"dataUrl": dataURL, "width": 24, "height": 16}},
				"video": map[string]interface{}{"coverUrl": dataURL}}
			var imageID string
			for attempt := range 2 {
				stored, err := PersistTaskGeneratedMediaResult(ingestor, task, result, func(model.Task) func(string) { return func(string) {} }, func(error) string { return "" })
				if err != nil {
					t.Fatal(err)
				}
				item := stored["images"].([]interface{})[0].(map[string]interface{})
				id := item["resourceId"].(string)
				if item["storageKey"] != "resource:"+id || (attempt > 0 && id != imageID) {
					t.Fatalf("unexpected canonical image reference %#v", item)
				}
				expected := frame.Bounds().Size()
				if tc.trimmed {
					expected = image.Pt(18, 12)
				}
				if intValue(item["width"]) != expected.X || intValue(item["height"]) != expected.Y {
					t.Fatalf("incorrect result dimensions %#v", item)
				}
				imageID = id
				check(id, tc.trimmed)
				check(stored["video"].(map[string]interface{})["resourceId"].(string), false)
			}
			deliverer := New(NewRepoStore(repo, localtask.PublicTaskInputJSON), trimTestMedia{deps: deps})
			for index, url := range []string{cdn.URL + "/frame.gif", dataURL} {
				raw, err := json.Marshal(map[string]any{"images": []map[string]string{{"url": url}}})
				if err != nil {
					t.Fatal(err)
				}
				remoteTask := model.Task{ID: "remote-" + strconv.Itoa(index), UserID: task.UserID, Type: task.Type, Status: task.Status, InputJSON: tc.input, ResultJSON: string(raw)}
				if err := db.Create(&remoteTask).Error; err != nil {
					t.Fatal(err)
				}
				var firstID string
				for attempt := range 2 {
					if err := deliverer.Deliver(remoteTask); err != nil {
						t.Fatal(err)
					}
					rows, err := NewRepoStore(repo, localtask.PublicTaskInputJSON).AssetRepresentationsForTask(remoteTask.ID)
					if err != nil || len(rows) != 1 {
						t.Fatalf("remote representations=%v, err=%v", rows, err)
					}
					id := rows[0].ResourceID
					if attempt > 0 && id != firstID {
						t.Fatal("replay changed the remote resource")
					}
					firstID = id
					check(id, tc.trimmed)
				}
			}
			if gets.Load() != 1 {
				t.Fatalf("download count=%d, want 1", gets.Load())
			}
		})
	}
}
