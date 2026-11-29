package comfyui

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
//
// M9：待 T1 后实现。目前直接按 秒数 × 24 取整，不对齐网格也不限范围。
func H3FrameCount(seconds float64) int {
	return int(seconds * 24)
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
// 认不出的结构保持原样，不报错。
//
// M9：待 T1 后实现。目前不改工作流，所以成片仍是工作流默认的秒数和尺寸。
func ApplyVideoParams(graph map[string]any, params VideoParams) error {
	return nil
}
