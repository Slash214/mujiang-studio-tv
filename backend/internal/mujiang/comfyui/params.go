package comfyui

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"math"
	"strings"
)

// VideoParams 是画布节点上要写进工作流的出片参数。零值表示保持工作流默认值。
type VideoParams struct {
	// Seconds 是用户要的成片秒数；H3 类节点会被换成合法档位，见 H3FrameCount。
	Seconds float64
	// Width、Height 是成片像素尺寸，例如 720P 横屏为 1280×720。
	Width  int
	Height int
	// GenerateAudio 为 false 时去掉成片音轨；nil 表示保持工作流默认。
	GenerateAudio *bool
}

// H3FrameCount 把秒数换成 H3 能出的帧数：24fps 下落在 17k+5 网格上，并限制在
// 训练范围 124～362 帧（约 5.17～15.08 秒）内。不在网格上的秒数一律向上取整
// （和模板节点、导演台一致，6 秒 → 158 帧），不足的取到 124。
// 调用方要把返回帧数 / 24 作为实际秒数回写给界面和任务记录。
func H3FrameCount(seconds float64) int {
	frames := seconds * 24
	if !(frames > 124) {
		return 124
	}
	if frames >= 362 {
		return 362
	}
	return int(math.Ceil((frames-5)/17))*17 + 5
}

// ApplyVideoParams 按工作流图结构把秒数、尺寸和音轨开关写进 API 格式工作流：
//   - H3 导演台（MiniMaxH3Director）：改 total_frames，并把 timeline_data 里当前任务类型的
//     分段 durationSec / frameCount / length 改成 H3FrameCount 的结果；
//     尺寸以二采节点（MiniMaxH3DirectorRefine）的 megapixels 为准，没有二采时改导演台 width/height。
//   - H3 参考生视频模板：length 连到算式节点时改算式输入的数值节点（单位秒，取对齐后的秒数）；
//     width/height 连到分辨率选择节点时改它的比例和百万像素。
//   - 其它视频节点：字面帧数按 fps 换算成 秒数 × fps + 1，字面尺寸直接改。
//   - 音轨：GenerateAudio 为 false 时断开合成视频节点的 audio 输入。
//
// 带 SaveVideo 的 H3 完整图在封装前缩放到准确尺寸，保存链路损坏时返回错误。
func ApplyVideoParams(graph map[string]any, params VideoParams) error {
	hasSize := params.Width > 0 && params.Height > 0
	width, height := float64(params.Width), float64(params.Height)
	megapixels := width * height / (1024 * 1024)
	directorWidth := max(1, math.RoundToEven(width/32)) * 32
	directorHeight := max(1, math.RoundToEven(height/32)) * 32
	frames := float64(H3FrameCount(params.Seconds))
	timelines := make(map[string]string)
	var fps float64
	hasH3 := false
	var saves []string
	// 先检查所有时间线，多段被拒绝时整张图仍保持原样。
	for id, node := range graph {
		class, inputs := workflowInputs(node)
		switch class {
		case "MiniMaxH3Director":
			hasH3 = true
			if params.Seconds > 0 || hasSize {
				raw, err := directorTimeline(inputs, params.Seconds > 0, frames, hasSize, directorWidth, directorHeight)
				if err != nil {
					return err
				}
				if raw != "" {
					timelines[id] = raw
				}
			}
		case "MiniMaxH3ReferenceToVideo", "MiniMaxH3DirectorRefine":
			hasH3 = true
		case "SaveVideo":
			saves = append(saves, id)
		case "CreateVideo":
			rate, _ := inputs["fps"].(float64)
			if rate > 0 {
				if fps == 0 {
					fps = rate
				} else if fps != rate {
					fps = -1 // 多个输出帧率不一致，保留原始字面帧数。
				}
			}
		}
	}
	var finalVideo string
	if hasSize && hasH3 && len(saves) > 0 {
		if len(saves) != 1 {
			return errors.New("多个 SaveVideo，无法确定目标保存分支")
		}
		var err error
		finalVideo, err = scaleSavedImages(graph, saves[0], width, height)
		if err != nil {
			return err
		}
	}
	for id, node := range graph {
		class, inputs := workflowInputs(node)
		switch class {
		case "MiniMaxH3Director":
			if raw, ok := timelines[id]; ok {
				inputs["timeline_data"] = raw
				if params.Seconds > 0 {
					setLiteral(inputs, "total_frames", frames)
					setLiteral(inputs, "frame_rate", 24)
				}
			}
			if hasSize {
				setLiteral(inputs, "width", directorWidth)
				setLiteral(inputs, "height", directorHeight)
			}
		case "MiniMaxH3DirectorRefine":
			if hasSize {
				setLiteral(inputs, "megapixels", megapixels)
			}
		case "MiniMaxH3ReferenceToVideo":
			if params.Seconds > 0 {
				_, expr := linkedInputs(graph, inputs["length"], 1, "ComfyMathExpression")
				_, duration := linkedInputs(graph, expr["values.a"], 0, "PrimitiveFloat")
				setLiteral(duration, "value", frames/24)
			}
			if hasSize {
				wID, selector := linkedInputs(graph, inputs["width"], 0, "ResolutionSelector")
				hID, _ := linkedInputs(graph, inputs["height"], 1, "ResolutionSelector")
				if wID != "" && wID == hID {
					if _, ok := selector["aspect_ratio"].(string); ok {
						selector["aspect_ratio"] = selectorAspectRatio(width / height)
						setLiteral(selector, "megapixels", megapixels)
					}
				}
			}
		case "EmptyHunyuanLatentVideo":
			if params.Seconds > 0 && fps > 0 {
				setLiteral(inputs, "length", math.Round(params.Seconds*fps)+1)
			}
			if hasSize {
				setLiteral(inputs, "width", width)
				setLiteral(inputs, "height", height)
			}
		case "CreateVideo":
			if params.GenerateAudio != nil && !*params.GenerateAudio && (finalVideo == "" || id == finalVideo) {
				delete(inputs, "audio")
			}
		}
	}
	return nil
}

func scaleSavedImages(graph map[string]any, saveID string, width, height float64) (string, error) {
	_, save := workflowInputs(graph[saveID])
	videoID, video := linkedInputs(graph, save["video"], 0, "CreateVideo")
	if videoID == "" {
		return "", fmt.Errorf("SaveVideo %s 的 video 必须连接 CreateVideo 输出 0", saveID)
	}
	// 固定分支 ID 使再次应用时可更新我们插入的节点，不覆盖用户自建节点。
	scaleID := "mujiang_final_scale_" + saveID
	original := video["images"]
	existingID, existing := linkedInputs(graph, original, 0, "ImageScale")
	if existingID == scaleID {
		if hasOtherConsumer(graph, scaleID, videoID, "images") || hasOtherConsumer(graph, videoID, saveID, "video") {
			return "", fmt.Errorf("最终尺寸节点 %s 已被其它分支使用，无法单独调整", scaleID)
		}
		original = existing["image"]
	} else if _, collision := graph[scaleID]; collision {
		return "", fmt.Errorf("工作流节点 ID %s 已占用", scaleID)
	}
	directorID, _ := linkedInputs(graph, original, 0, "MiniMaxH3Director")
	decodeID, _ := linkedInputs(graph, original, 0, "VAEDecode")
	if directorID == "" && decodeID == "" {
		return "", fmt.Errorf("CreateVideo %s 缺少可识别的 H3 图像输出连接", videoID)
	}
	// 其它输出也使用该视频时，只为选中的保存分支复制封装节点。
	if hasOtherConsumer(graph, videoID, saveID, "video") {
		copyID := "mujiang_final_video_" + saveID
		if _, collision := graph[copyID]; collision {
			return "", fmt.Errorf("工作流节点 ID %s 已占用", copyID)
		}
		node := maps.Clone(graph[videoID].(map[string]any))
		video = maps.Clone(video)
		node["inputs"] = video
		graph[copyID] = node
		save["video"] = []any{copyID, float64(0)}
		videoID = copyID
	}
	graph[scaleID] = map[string]any{"class_type": "ImageScale", "inputs": map[string]any{
		"image": original, "width": width, "height": height, "upscale_method": "lanczos", "crop": "center",
	}}
	video["images"] = []any{scaleID, float64(0)}
	return videoID, nil
}

func hasOtherConsumer(graph map[string]any, sourceID, consumerID, field string) bool {
	for id, node := range graph {
		_, inputs := workflowInputs(node)
		for key, value := range inputs {
			link, _ := value.([]any)
			if len(link) == 2 && link[0] == sourceID && (id != consumerID || key != field) {
				return true
			}
		}
	}
	return false
}

func workflowInputs(raw any) (string, map[string]any) {
	node, _ := raw.(map[string]any)
	class, _ := node["class_type"].(string)
	inputs, _ := node["inputs"].(map[string]any)
	return class, inputs
}

func linkedInputs(graph map[string]any, raw any, slot float64, class string) (string, map[string]any) {
	link, _ := raw.([]any)
	if len(link) != 2 || link[1] != slot {
		return "", nil
	}
	id, _ := link[0].(string)
	linkedClass, inputs := workflowInputs(graph[id])
	if linkedClass != class || inputs == nil {
		return "", nil
	}
	return id, inputs
}

func setLiteral(inputs map[string]any, key string, value float64) {
	if _, ok := inputs[key].(float64); ok {
		inputs[key] = value
	}
}

func directorTimeline(inputs map[string]any, hasDuration bool, frames float64, hasSize bool, width, height float64) (string, error) {
	task, _ := inputs["task_type"].(string)
	key, _, _ := strings.Cut(task, "—")
	raw, _ := inputs["timeline_data"].(string)
	var timeline map[string]any
	if json.Unmarshal([]byte(raw), &timeline) != nil {
		return "", nil
	}
	workspaces, _ := timeline["batchWorkspaces"].(map[string]any)
	active, _ := workspaces[strings.TrimSpace(key)].(map[string]any)
	valid := false
	for _, scope := range []map[string]any{timeline, active} {
		segments, _ := scope["segments"].([]any)
		if hasDuration && len(segments) > 1 {
			return "", errors.New("多段请在导演台里编辑")
		}
		if len(segments) == 0 {
			continue
		}
		segment, ok := segments[0].(map[string]any)
		if !ok {
			continue
		}
		valid = true
		if hasDuration {
			segment["durationSec"] = frames / 24
			segment["frameCount"] = frames
			segment["length"] = frames
			segment["_videoFrameCount"] = frames
			segment["frameRate"] = 24
		}
	}
	if !valid {
		return "", nil
	}
	for _, scope := range []map[string]any{timeline, active} {
		if scope == nil {
			continue
		}
		if hasDuration {
			scope["durationSec"] = frames / 24
			scope["totalFrames"] = frames
			scope["frameRate"] = 24
			if gen, ok := scope["gen"].(map[string]any); ok {
				gen["defaultFrameCount"] = frames
			}
		}
		if hasSize {
			scope["width"], scope["height"] = width, height
			output, _ := scope["output"].(map[string]any)
			if output == nil {
				output = make(map[string]any)
				scope["output"] = output
			}
			output["mode"], output["width"], output["height"] = "fixed", width, height
		}
	}
	data, err := json.Marshal(timeline)
	return string(data), err
}

func selectorAspectRatio(target float64) string {
	options := []struct {
		ratio float64
		label string
	}{
		{1, "1:1 (Square)"}, {2.0 / 3, "2:3 (Portrait Photo)"}, {3.0 / 2, "3:2 (Photo)"},
		{3.0 / 4, "3:4 (Portrait Standard)"}, {4.0 / 3, "4:3 (Standard)"},
		{9.0 / 16, "9:16 (Portrait Widescreen)"}, {16.0 / 9, "16:9 (Widescreen)"}, {21.0 / 9, "21:9 (Ultrawide)"},
	}
	best := options[0]
	for _, opt := range options[1:] {
		if math.Abs(target-opt.ratio) < math.Abs(target-best.ratio) {
			best = opt
		}
	}
	return best.label
}
