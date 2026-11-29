package comfyui

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"reflect"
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
	// 保留实际 IV2 /history 中参与执行的字段和非活动工作区，略去媒体与提示词。
	timeline := `{
		"version":5,"totalFrames":124,"durationSec":20,"frameRate":24,"gen":{"defaultFrameCount":124},
		"width":864,"height":480,"output":{"width":864,"height":480,"maxExportFrames":0},
		"segments":[{"start":0,"durationSec":5,"frameCount":124,"length":124}],
		"batchWorkspaces":{
			"i2v":{"selectedIndex":0,"segments":[{"start":0,"durationSec":5,"frameCount":124,"length":124,"_videoFrameCount":124,"frameRate":24}]},
			"t2v":{"totalFrames":362,"segments":[{},{}]}
		}
	}`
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
	type scope struct {
		TotalFrames, FrameRate, Width, Height int
		DurationSec                           float64
		Segments                              []map[string]any
		Output                                struct {
			Mode          string
			Width, Height int
		}
		Gen struct{ DefaultFrameCount int }
	}
	var parsed struct {
		scope
		BatchWorkspaces map[string]scope
	}
	if err := json.Unmarshal([]byte(raw), &parsed); err != nil {
		t.Fatal(err)
	}
	for _, s := range []scope{parsed.scope, parsed.BatchWorkspaces["i2v"]} {
		if len(s.Segments) != 1 || s.TotalFrames != 158 || s.DurationSec != 158.0/24 || s.FrameRate != 24 {
			t.Fatalf("时间线总长应为 158 帧，得到 %+v", s)
		}
		segment := s.Segments[0]
		if segment["frameCount"] != float64(158) || segment["length"] != float64(158) ||
			segment["_videoFrameCount"] != float64(158) || segment["durationSec"] != 158.0/24 || segment["frameRate"] != float64(24) {
			t.Fatalf("活动分段应改为 158 帧，得到 %v", segment)
		}
		if s.Width != 1280 || s.Height != 704 || s.Output.Width != 1280 || s.Output.Height != 704 || s.Output.Mode != "fixed" {
			t.Fatalf("时间线应固定到 1280×704，得到 %+v", s)
		}
	}
	if parsed.Gen.DefaultFrameCount != 158 || parsed.BatchWorkspaces["t2v"].TotalFrames != 362 || len(parsed.BatchWorkspaces["t2v"].Segments) != 2 {
		t.Fatal("应更新默认帧数并保留非活动工作区")
	}
	megapixels, _ := nodeInput(t, graph, "18", "megapixels").(float64)
	if megapixels != 0.87890625 {
		t.Fatalf("二采放大目标应为 0.87890625 MP，得到 %v", megapixels)
	}
	if got := nodeInput(t, graph, "6", "audio"); got != nil {
		t.Fatalf("关闭音轨后 CreateVideo 不应再接 audio，得到 %v", got)
	}
	if nodeInput(t, graph, "12", "width") != float64(1280) || nodeInput(t, graph, "12", "height") != float64(704) {
		t.Fatal("有二采时，一采尺寸应按 32 对齐")
	}
	inputs := graph["12"].(map[string]any)["inputs"].(map[string]any)
	for _, multiple := range []string{
		`{"segments":[{},{}],"batchWorkspaces":{"i2v":{"segments":[{}]}}}`,
		`{"segments":[{}],"batchWorkspaces":{"i2v":{"segments":[{},{}]}}}`,
	} {
		inputs["timeline_data"] = multiple
		before, _ := json.Marshal(graph)
		if err := ApplyVideoParams(graph, VideoParams{Seconds: 10, Width: 720, Height: 1280}); err == nil {
			t.Fatal("多段时间线应提示在导演台编辑")
		}
		after, _ := json.Marshal(graph)
		if string(before) != string(after) {
			t.Fatal("拒绝多段时间线时应保留整张图")
		}
	}
}

func TestApplyVideoParamsDirectorSizeOnly(t *testing.T) {
	for _, tc := range []struct {
		width, height                 int
		wantWidth, wantHeight, wantMP float64
	}{
		{1280, 720, 1280, 704, 0.87890625},
		{720, 1280, 704, 1280, 0.87890625},
		{1920, 1080, 1920, 1088, 1.9775390625},
		{1080, 1920, 1088, 1920, 1.9775390625},
	} {
		graph := map[string]any{
			"12": map[string]any{"class_type": "MiniMaxH3Director", "inputs": map[string]any{
				"width": float64(864), "height": float64(480),
				"timeline_data": `{"totalFrames":124,"segments":[{"length":124}],"output":{"mode":"long_edge","width":864,"height":480}}`,
			}},
			"18": map[string]any{"class_type": "MiniMaxH3DirectorRefine", "inputs": map[string]any{"megapixels": float64(2)}},
		}
		if err := ApplyVideoParams(graph, VideoParams{Width: tc.width, Height: tc.height}); err != nil {
			t.Fatal(err)
		}
		raw := nodeInput(t, graph, "12", "timeline_data").(string)
		var timeline struct {
			TotalFrames int
			Output      struct {
				Mode          string
				Width, Height float64
			}
		}
		if err := json.Unmarshal([]byte(raw), &timeline); err != nil {
			t.Fatal(err)
		}
		if timeline.TotalFrames != 124 || timeline.Output.Mode != "fixed" || timeline.Output.Width != tc.wantWidth ||
			timeline.Output.Height != tc.wantHeight || nodeInput(t, graph, "18", "megapixels") != tc.wantMP {
			t.Fatalf("%d×%d 尺寸设置错误：%+v，二采 %v MP", tc.width, tc.height, timeline, nodeInput(t, graph, "18", "megapixels"))
		}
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
	if megapixels != 0.87890625 {
		t.Fatalf("1280×720 应为 0.87890625 MP，得到 %v", megapixels)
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

// IV2 与 T2V 的导出链来自本机导演台模板。节点 12 输出图像、音频和帧率，
// 二采节点向导演台提供配置；FastH3 使用仓库中的完整 API 图。
func directorExportGraph(mode string) map[string]any {
	return map[string]any{
		"12": map[string]any{"class_type": "MiniMaxH3Director", "inputs": map[string]any{
			"task_type": mode, "timeline_data": `{"segments":[{}]}`, "width": float64(864), "height": float64(480),
			"refine": []any{"18", float64(0)},
		}},
		"18": map[string]any{"class_type": "MiniMaxH3DirectorRefine", "inputs": map[string]any{"megapixels": float64(2)}},
		"6": map[string]any{"class_type": "CreateVideo", "inputs": map[string]any{
			"images": []any{"12", float64(0)}, "audio": []any{"12", float64(1)}, "fps": []any{"12", float64(2)},
		}},
		"7": map[string]any{"class_type": "SaveVideo", "inputs": map[string]any{"video": []any{"6", float64(0)}}},
	}
}

func TestApplyVideoParamsExactSavedSize(t *testing.T) {
	body, err := os.ReadFile(filepath.Join("..", "..", "..", "..", "plugins", "mujiang-comfyui", "presets.json"))
	if err != nil {
		t.Fatal(err)
	}
	var presets struct{ Resolutions []struct{ Width, Height int } }
	if err := json.Unmarshal(body, &presets); err != nil {
		t.Fatal(err)
	}
	for _, mode := range []string{"i2v", "t2v", "r2v"} {
		t.Run(mode, func(t *testing.T) {
			graph, saveID, videoID := directorExportGraph(mode), "7", "6"
			if mode == "r2v" {
				graph, saveID, videoID = loadFixtureGraph(t, "fasth3-omni-r2v-8step.json"), "92", "130"
			}
			_, video := workflowInputs(graph[videoID])
			image, audio, fps := video["images"], video["audio"], video["fps"]
			graph["preview"] = map[string]any{"class_type": "PreviewImage", "inputs": map[string]any{"images": image}}
			before := len(graph)
			for _, res := range presets.Resolutions {
				for _, size := range [][2]int{{res.Width, res.Height}, {res.Height, res.Width}} {
					if err := ApplyVideoParams(graph, VideoParams{Width: size[0], Height: size[1]}); err != nil {
						t.Fatal(err)
					}
					saved, _ := linkedInputs(graph, nodeInput(t, graph, saveID, "video"), 0, "CreateVideo")
					_, scale := linkedInputs(graph, nodeInput(t, graph, videoID, "images"), 0, "ImageScale")
					if saved != videoID || scale["width"] != float64(size[0]) || scale["height"] != float64(size[1]) ||
						scale["upscale_method"] != "lanczos" || scale["crop"] != "center" || !reflect.DeepEqual(scale["image"], image) {
						t.Fatalf("保存链路未按 %v 写入尺寸，得到 %v", size, scale)
					}
					if len(graph) != before+1 || !reflect.DeepEqual(video["fps"], fps) || !reflect.DeepEqual(video["audio"], audio) ||
						!reflect.DeepEqual(nodeInput(t, graph, "preview", "images"), image) {
						t.Fatal("多次应用不应增加额外节点或改动音频、帧率和其它消费者")
					}
				}
			}
		})
	}
}

func TestApplyVideoParamsProtectsOutputBranches(t *testing.T) {
	graph := directorExportGraph("i2v")
	source := []any{"6", float64(0)}
	graph["preview"] = map[string]any{"class_type": "PreviewVideo", "inputs": map[string]any{"video": source}}
	off := false
	params := VideoParams{Width: 1280, Height: 720, GenerateAudio: &off}
	if err := ApplyVideoParams(graph, params); err != nil {
		t.Fatal(err)
	}
	id, packed := linkedInputs(graph, nodeInput(t, graph, "7", "video"), 0, "CreateVideo")
	if id == "" || id == "6" || packed["audio"] != nil || nodeInput(t, graph, "6", "audio") == nil ||
		!reflect.DeepEqual(nodeInput(t, graph, "preview", "video"), source) || !reflect.DeepEqual(nodeInput(t, graph, "6", "images"), []any{"12", float64(0)}) {
		t.Fatal("保存分支改动影响了其它视频消费者")
	}
	for _, broken := range []struct {
		id, field string
		link      any
	}{
		{"7", "video", nil}, {"7", "video", []any{"missing", float64(0)}}, {"6", "images", []any{"12", float64(1)}}, {"6", "images", []any{"missing", float64(0)}},
	} {
		graph := directorExportGraph("i2v")
		_, inputs := workflowInputs(graph[broken.id])
		inputs[broken.field] = broken.link
		before, _ := json.Marshal(graph)
		if err := ApplyVideoParams(graph, params); err == nil {
			t.Fatalf("未报告损坏的 %s.%s", broken.id, broken.field)
		}
		after, _ := json.Marshal(graph)
		if string(before) != string(after) {
			t.Fatal("保存链路校验失败后工作流发生变更")
		}
	}
}
