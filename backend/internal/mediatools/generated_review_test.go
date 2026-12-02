package mediatools

import (
	"bytes"
	"context"
	"encoding/binary"
	"image/jpeg"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestReviewCutsStayInsideShotAndPersistTwelveFrameSheet(t *testing.T) {
	bin, err := ResolveFFmpeg()
	if err != nil {
		t.Skip("ffmpeg unavailable")
	}
	path := filepath.Join(t.TempDir(), "cut.mp4")
	cmd := exec.Command(bin, "-loglevel", "error", "-f", "lavfi", "-i", "color=black:s=96x64:r=24:d=1", "-f", "lavfi", "-i", "color=white:s=96x64:r=24:d=1", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0", "-c:v", "mpeg4", path)
	if output, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("video fixture: %v %s", err, output)
	}
	silent := false
	save := func(i int, data []byte) (string, error) {
		img, err := jpeg.Decode(bytes.NewReader(data))
		if err != nil {
			return "", err
		}
		if img.Bounds().Dx() != 960 || img.Bounds().Dy() != 480 {
			t.Fatal(img.Bounds())
		}
		return "/api/resources/sheet/file", nil
	}
	one := ReviewLocalVideo(context.Background(), path, []ReviewRequest{{ID: "shot", Frames: 48, HasDialogue: &silent}}, save)
	if len(one.Shots[0].SceneCuts) != 1 || math.Abs(one.Shots[0].SceneCuts[0]-1) > .05 || one.Status != "warning" || one.Shots[0].ContactSheetURL == "" {
		t.Fatalf("%+v", one)
	}
	two := ReviewLocalVideo(context.Background(), path, []ReviewRequest{{ID: "first", Frames: 24, HasDialogue: &silent}, {ID: "second", Frames: 24, HasDialogue: &silent}}, save)
	if !two.Shots[1].BoundaryCut || two.Status != "warning" || two.Shots[1].SpeechDetected == nil || *two.Shots[1].SpeechDetected {
		t.Fatalf("%+v", two)
	}
}

func TestSpeechActivityRejectsStationaryTonesAndDetectsModulatedVoicing(t *testing.T) {
	raw := make([]byte, 16000)
	for i := 0; i < 8000; i++ {
		binary.LittleEndian.PutUint16(raw[i*2:], uint16(int16(4000*math.Sin(2*math.Pi*220*float64(i)/8000))))
	}
	if got := speechRanges(raw); len(got) != 0 {
		t.Fatalf("steady tone: %v", got)
	}
	var phase float64
	for i := 0; i < 8000; i++ {
		x := float64(i) / 8000
		phase += 2 * math.Pi * (145 + 38*x) / 8000
		v := math.Sin(phase) + .9*math.Sin(3*phase) + (.4+.3*math.Sin(18*x))*math.Sin(7*phase) + .4*math.Sin(12*phase)
		binary.LittleEndian.PutUint16(raw[i*2:], uint16(int16(v*2500)))
	}
	if got := speechRanges(raw); len(got) != 1 || got[0][1]-got[0][0] < .5 {
		t.Fatalf("modulated voicing: %v", got)
	}
}

// Optional local speech specimen for exercising the desktop's own decoder.
func TestSpeechActivitySpokenSpecimen(t *testing.T) {
	path := os.Getenv("MUJIANG_REVIEW_SPEECH_FIXTURE")
	if path == "" {
		t.Skip("no local speech specimen")
	}
	bin, err := ResolveFFmpeg()
	if err != nil {
		t.Fatal(err)
	}
	pcm, err := exec.Command(bin, "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "pipe:1").Output()
	if err != nil {
		t.Fatal(err)
	}
	found := speechRanges(pcm)
	if len(found) == 0 {
		t.Fatal("no speech detected")
	}
	t.Logf("Detected speech intervals: %v", found)
}
