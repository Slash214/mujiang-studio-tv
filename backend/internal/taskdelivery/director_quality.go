package taskdelivery

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"infinite-canvas/backend/internal/asset"
	"infinite-canvas/backend/internal/mediatools"
)

//go:embed director_quality.py
var directorAdapter string

type localReference struct {
	Name  string `json:"name"`
	Image string `json:"image,omitempty"`
	Voice string `json:"voice,omitempty"`
}
type localQualityInput struct {
	Video       string           `json:"video"`
	Start       float64          `json:"start"`
	End         float64          `json:"end"`
	HasDialogue *bool            `json:"hasDialogue"`
	Dialogue    string           `json:"dialogue"`
	References  []localReference `json:"references"`
}

var ownedID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// Reject playlists, command scripts and URL descriptors even if the record was
// labelled as media. Only local, self-contained binary assets enter analyzers.
func reviewFileKind(f *os.File, kind string) bool {
	var head [512]byte
	n, err := f.ReadAt(head[:], 0)
	if n == 0 || (err != nil && err != io.EOF) {
		return false
	}
	data := head[:n]
	mime := http.DetectContentType(data)
	if strings.HasPrefix(mime, kind+"/") {
		return true
	}
	if kind == "audio" {
		return bytes.HasPrefix(data, []byte("fLaC")) || bytes.HasPrefix(data, []byte("OggS")) || bytes.HasPrefix(data, []byte("ID3")) || (n >= 2 && data[0] == 0xff && data[1]&0xe0 == 0xe0)
	}
	// QuickTime/ISO BMFF, including mov and m4a.
	return (kind == "video" || kind == "audio") && n >= 12 && bytes.Equal(data[4:8], []byte("ftyp"))
}

func (s StoryboardReviewer) referencePath(user, id, kind string) string {
	if !ownedID.MatchString(id) {
		return ""
	}
	r, err := s.Lookup(user, id)
	if err != nil || r == nil || r.Kind != kind || r.UserID != user {
		return ""
	}
	f, err := asset.NewFileStore(s.DataDir).Open(r.ObjectKey)
	if err != nil {
		return ""
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || !st.Mode().IsRegular() || !reviewFileKind(f, kind) {
		return ""
	}
	return f.Name()
}

func qualityUnavailable(r *mediatools.VideoReview, reason string) {
	for i := range r.Shots {
		for _, item := range []struct{ k, label string }{{"ocr", "烧字"}, {"asr", "台词完整性"}, {"voice", "音色"}, {"face", "人脸一致性"}} {
			r.Shots[i].QualityChecks = append(r.Shots[i].QualityChecks, mediatools.QualityCheck{Kind: item.k, Status: "unscorable", Detail: item.label + " · 不可评分：" + reason})
		}
	}
}

func (s StoryboardReviewer) directorQuality(ctx context.Context, user, video string, shots []mediatools.ReviewRequest, r *mediatools.VideoReview) {
	root := os.Getenv("MUJIANG_DIRECTOR_TOOLS")
	if root == "" && runtime.GOOS == "windows" {
		root = `D:\幕匠资料\skills\daydreamer-h3-director\tools`
	}
	if info, err := os.Stat(root); !filepath.IsAbs(root) || err != nil || !info.IsDir() {
		qualityUnavailable(r, "未安装导演质检脚本")
		return
	}
	python := os.Getenv("MUJIANG_DIRECTOR_PYTHON")
	if python == "" {
		python = "python3"
		if runtime.GOOS == "windows" {
			python = "python"
		}
	}
	interpreter, err := exec.LookPath(python)
	if err != nil {
		qualityUnavailable(r, "未安装质检 Python")
		return
	}
	ffmpeg, err := mediatools.ResolveFFmpeg()
	if err != nil {
		qualityUnavailable(r, "缺少 FFmpeg")
		return
	}
	tmp := filepath.Join(s.DataDir, "tmp")
	if os.MkdirAll(tmp, 0700) != nil {
		qualityUnavailable(r, "无法创建质检工作目录")
		return
	}
	dir, err := os.MkdirTemp(tmp, "director-review-")
	if err != nil {
		qualityUnavailable(r, "无法创建临时工作目录")
		return
	}
	defer os.RemoveAll(dir)
	inputs := make([]localQualityInput, len(shots))
	for i, shot := range shots {
		inputs[i] = localQualityInput{Video: video, Start: r.Shots[i].StartSeconds, End: r.Shots[i].EndSeconds, HasDialogue: shot.HasDialogue, Dialogue: shot.Dialogue}
		if len(shot.Dialogue) > 8192 || len(shot.References) > 16 {
			qualityUnavailable(r, "质检描述超出单镜范围")
			return
		}
		for _, ref := range shot.References {
			if len(ref.Name) > 256 {
				continue
			}
			inputs[i].References = append(inputs[i].References, localReference{Name: ref.Name, Image: s.referencePath(user, ref.ImageID, "image"), Voice: s.referencePath(user, ref.VoiceID, "audio")})
		}
	}
	raw, err := json.Marshal(inputs)
	if err != nil {
		qualityUnavailable(r, "质检描述无效")
		return
	}
	limit, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	cmd := exec.CommandContext(limit, interpreter, "-X", "utf8", "-I", "-B", "-c", directorAdapter, root, ffmpeg)
	mediatools.HideConsole(cmd)
	cmd.Dir = dir
	cmd.Stdin = bytes.NewReader(raw)
	for _, k := range []string{"PATH", "SystemRoot", "WINDIR", "LD_LIBRARY_PATH", "TESSDATA_PREFIX", "DS_PARAFORMER_MODEL", "DS_FSMN_VAD_MODEL", "DS_CT_PUNC_MODEL", "DS_CAMPP_MODEL", "DS_INSIGHTFACE_ROOT"} {
		if v := os.Getenv(k); v != "" {
			cmd.Env = append(cmd.Env, k+"="+v)
		}
	}
	cmd.Env = append(cmd.Env, "TMP="+dir, "TMPDIR="+dir, "TEMP="+dir, "HOME="+dir, "USERPROFILE="+dir, "XDG_CACHE_HOME="+dir, "CUDA_VISIBLE_DEVICES=-1", "HF_HUB_OFFLINE=1", "TRANSFORMERS_OFFLINE=1", "MODELSCOPE_OFFLINE=1", "PYTHONUTF8=1")
	output, err := cmd.Output()
	var results [][]mediatools.QualityCheck
	if err != nil || json.Unmarshal(output, &results) != nil || len(results) != len(shots) {
		qualityUnavailable(r, "脚本超时或未返回有效结果")
		return
	}
	for i, checks := range results {
		r.Shots[i].QualityChecks = checks
		for _, check := range checks {
			if check.Status == "warning" && strings.TrimSpace(check.Detail) != "" {
				r.Shots[i].Warnings = append(r.Shots[i].Warnings, check.Detail)
				r.Status = "warning"
			}
		}
	}
}
