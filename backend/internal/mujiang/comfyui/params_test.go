package comfyui

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
)

func loadFixtureGraph(t *testing.T, name string) map[string]any {
	t.Helper()
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "fixtures", "workflows", name))
	if err != nil {
		t.Fatal(err)
	}
	var graph map[string]any
	if err := json.Unmarshal(body, &graph); err != nil {
		t.Fatal(err)
	}
	return graph
}

func nodeInput(t *testing.T, graph map[string]any, nodeID, input string) any {
	t.Helper()
	node, _ := graph[nodeID].(map[string]any)
	inputs, _ := node["inputs"].(map[string]any)
	if inputs == nil {
		t.Fatalf("节点 %s 不存在或没有 inputs", nodeID)
	}
	return inputs[input]
}

// H3 帧数在 24fps 下落在 17k+5 网格（导演台 total_frames 的节点说明），参考生视频节点
// 声明训练范围约 124～362 帧。3 秒不足下限，只能出 124 帧（5.17 秒）。
// 取整方向统一向上，和模板节点、导演台一致：/history 里 durationSec=6 的分段是 158 帧。
func TestH3FrameCountSnapsToTrainedGrid(t *testing.T) {
	for seconds, want := range map[float64]int{3: 124, 5: 124, 5.1: 124, 5.2: 141, 5.5: 141, 6: 158, 6.58: 158, 10: 243, 15: 362, 20: 362} {
		if got := H3FrameCount(seconds); got != want {
			t.Fatalf("%v 秒应为 %d 帧，得到 %d", seconds, want, got)
		}
	}
}

// 《既往》M9 实际提交的 IV2 图（ComfyUI /history 读出）：导演台 total_frames=496、width=864、height=480，
// timeline_data 里 i2v 分段 durationSec=5 / frameCount=124；二采 mode=latent_upscale、megapixels=2，
// 成片 124 帧 1952×1088。节点上设的 6 秒、720P 一项都没写进去。
func TestApplyVideoParamsDrivesH3DirectorTimeline(t *testing.T) {
	timeline := `{"batchWorkspaces":{"i2v":{"segments":[{"start":0,"durationSec":5,"frameCount":124,"length":124,"_videoFrameCount":124,"frameRate":24}]}},"durationSec":20,"frameRate":24}`
	graph := map[string]any{
		"12": map[string]any{"class_type": "MiniMaxH3Director", "inputs": map[string]any{"task_type": "i2v — 图生视频(Image to Video)", "total_frames": float64(496), "width": float64(864), "height": float64(480), "frame_rate": float64(24), "timeline_data": timeline}},
		"18": map[string]any{"class_type": "MiniMaxH3DirectorRefine", "inputs": map[string]any{"mode": "latent_upscale", "megapixels": float64(2)}},
		"6":  map[string]any{"class_type": "CreateVideo", "inputs": map[string]any{"audio": []any{"12", float64(1)}, "images": []any{"12", float64(0)}}},
	}
	off := false
	if err := ApplyVideoParams(graph, VideoParams{Seconds: 6, Width: 1280, Height: 720, GenerateAudio: &off}); err != nil {
		t.Fatal(err)
	}
	if got := nodeInput(t, graph, "12", "total_frames"); got != float64(158) {
		t.Fatalf("6 秒应向上对齐到 158 帧，得到 %v", got)
	}
	raw, _ := nodeInput(t, graph, "12", "timeline_data").(string)
	var parsed struct {
		BatchWorkspaces map[string]struct {
			Segments []map[string]any `json:"segments"`
		} `json:"batchWorkspaces"`
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		t.Fatal(err)
	}
	segment := parsed.BatchWorkspaces["i2v"].Segments[0]
	if segment["frameCount"] != float64(158) || segment["length"] != float64(158) ||
		segment["_videoFrameCount"] != float64(158) || segment["durationSec"] != 158.0/24 {
		t.Fatalf("i2v 分段应改为 158 帧，得到 %v", segment)
	}
	megapixels, _ := nodeInput(t, graph, "18", "megapixels").(float64)
	if math.Abs(megapixels-0.92) > 0.01 {
		t.Fatalf("二采放大目标应按 1280×720 约 0.92 百万像素，得到 %v", megapixels)
	}
	if got := nodeInput(t, graph, "6", "audio"); got != nil {
		t.Fatalf("关闭音轨后 CreateVideo 不应再接 audio，得到 %v", got)
	}
	if nodeInput(t, graph, "12", "width") != float64(1280) || nodeInput(t, graph, "12", "height") != float64(736) {
		t.Fatal("有二采时，一采尺寸应按 32 对齐")
	}
	inputs := graph["12"].(map[string]any)["inputs"].(map[string]any)
	inputs["timeline_data"] = `{"batchWorkspaces":{"i2v":{"segments":[{},{}]}}}`
	before, _ := json.Marshal(graph)
	if err := ApplyVideoParams(graph, VideoParams{Seconds: 10, Width: 720, Height: 1280}); err == nil {
		t.Fatal("多段时间线应提示在导演台编辑")
	}
	after, _ := json.Marshal(graph)
	if string(before) != string(after) {
		t.Fatal("拒绝多段时间线时应保留整张图")
	}
}

// 参考生视频模板：时长是 PrimitiveFloat(132) → 算式(131，对齐 17k+5) → 生成节点(136).length，
// 尺寸是 ResolutionSelector(115) → 136.width/height，音轨是 CreateVideo(130).audio。
func TestApplyVideoParamsDrivesExpressionDurationAndResolution(t *testing.T) {
	graph := loadFixtureGraph(t, "fasth3-omni-r2v-8step.json")
	graph["115"].(map[string]any)["inputs"].(map[string]any)["aspect_ratio"] = "9:16 (Portrait Widescreen)"
	off := false
	if err := ApplyVideoParams(graph, VideoParams{Seconds: 6, Width: 1280, Height: 720, GenerateAudio: &off}); err != nil {
		t.Fatal(err)
	}
	if got, _ := nodeInput(t, graph, "132", "value").(float64); math.Abs(got-158.0/24) > 1e-9 {
		t.Fatalf("时长数值节点应改为对齐后的 158/24 秒，得到 %v", got)
	}
	if got := nodeInput(t, graph, "115", "aspect_ratio"); got != "16:9 (Widescreen)" {
		t.Fatalf("横屏 720P 应选 16:9，得到 %v", got)
	}
	megapixels, _ := nodeInput(t, graph, "115", "megapixels").(float64)
	if math.Abs(megapixels-0.92) > 0.01 {
		t.Fatalf("1280×720 应约 0.92 百万像素，得到 %v", megapixels)
	}
	if got := nodeInput(t, graph, "130", "audio"); got != nil {
		t.Fatalf("关闭音轨后 CreateVideo 不应再接 audio，得到 %v", got)
	}
	// 算式节点和其它节点不动。
	if got := nodeInput(t, graph, "131", "expression"); got == nil {
		t.Fatal("算式节点不应被改坏")
	}
}

// 非 H3 的视频节点不套 H3 网格，按 秒数 × fps + 1 换算。
func TestApplyVideoParamsConvertsLiteralFrames(t *testing.T) {
	graph := map[string]any{
		"10": map[string]any{"class_type": "EmptyHunyuanLatentVideo", "inputs": map[string]any{"width": float64(1952), "height": float64(1088), "length": float64(121), "batch_size": float64(1)}},
		"20": map[string]any{"class_type": "CreateVideo", "inputs": map[string]any{"fps": float64(24), "images": []any{"30", float64(0)}}},
	}
	if err := ApplyVideoParams(graph, VideoParams{Seconds: 3, Width: 1280, Height: 720}); err != nil {
		t.Fatal(err)
	}
	if got := nodeInput(t, graph, "10", "length"); got != float64(73) {
		t.Fatalf("3 秒 × 24fps + 1 应为 73 帧，得到 %v", got)
	}
	if nodeInput(t, graph, "10", "width") != float64(1280) || nodeInput(t, graph, "10", "height") != float64(720) {
		t.Fatalf("字面尺寸应直接改为 1280×720，得到 %v×%v", nodeInput(t, graph, "10", "width"), nodeInput(t, graph, "10", "height"))
	}
}

func TestApplyVideoParamsKeepsUnknownGraphs(t *testing.T) {
	graph := map[string]any{"1": map[string]any{"class_type": "SaveImage", "inputs": map[string]any{"filename_prefix": "x"}}}
	before, _ := json.Marshal(graph)
	if err := ApplyVideoParams(graph, VideoParams{Seconds: 3, Width: 1280, Height: 720}); err != nil {
		t.Fatalf("认不出的结构不应报错：%v", err)
	}
	after, _ := json.Marshal(graph)
	if string(before) != string(after) {
		t.Fatalf("认不出的结构应保持原样：%s → %s", before, after)
	}
}
