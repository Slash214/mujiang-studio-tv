package app

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/assets"
	"infinite-canvas/backend/internal/mediatools"
	"infinite-canvas/backend/internal/model"
)

func TestStoryboardReviewIsOwnedPersistentAndAdvisory(t *testing.T) {
	bin, err := mediatools.ResolveFFmpeg()
	if err != nil {
		t.Skip("ffmpeg unavailable")
	}
	dir := t.TempDir()
	svc, db := newGenerationDeliveryMediaService(t, filepath.Join(dir, "db.sqlite"), dir)
	defer closeDB(t, db)
	file := filepath.Join(dir, "clip.mp4")
	cmd := exec.Command(bin, "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=96x64:rate=24:duration=1", "-c:v", "mpeg4", file)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v %s", err, out)
	}
	body, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	resource, err := svc.resourceDomain().UploadLocalFile("user-1", "clip.mp4", int64(len(body)), "video", 96, 64, 1000, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	task := model.Task{ID: "review-fixture", UserID: "user-1", InputJSON: `{"metadata":{"providerOptions":{"mujiang-comfyui":{"reviewShots":[{"id":"row","frames":24,"hasDialogue":false}]}}}}`}
	result := map[string]interface{}{"mode": "video", "video": map[string]interface{}{"storageKey": "resource:" + resource.ID}}
	review := func() mediatools.ShotReview {
		persisted, e := svc.persistTaskGeneratedMediaResult(task, result)
		if e != nil {
			t.Fatal(e)
		}
		report, ok := persisted["t8Review"].(mediatools.VideoReview)
		if !ok || len(report.Shots) != 1 {
			t.Fatalf("missing report: %+v", report)
		}
		return report.Shots[0]
	}
	first := review()
	if first.ID != "row" || first.ContactSheetURL == "" || first.EndSeconds != 1 {
		t.Fatalf("%+v", first)
	}
	if review().ContactSheetURL != first.ContactSheetURL {
		t.Fatal("duplicate review resource on recovery")
	}
	_, stream, err := svc.OpenResource(task.UserID, assets.IDFromFileURL(first.ContactSheetURL))
	if err != nil {
		t.Fatal(err)
	}
	stream.Close()
	task.UserID = "other"
	if foreign := review(); foreign.ContactSheetURL != "" || len(foreign.Warnings) == 0 {
		t.Fatalf("foreign result: %+v", foreign)
	}
}
