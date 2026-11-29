// 幕匠：分镜表批量生成视频时的模型和秒数取值（M7、M8）。
// 目前函数体照搬现状，用来让测试复现问题；修复排在 T1 之后，设计见 docs/mujiang/设计-M6-M9.md。
import { defaultComfyUIModelOption } from "@/lib/canvas/comfyui-model-option";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata, StoryboardRow } from "@/types/canvas";

/**
 * 分镜表「生成视频」批量提交时，某个镜头视频节点实际要用的模型。
 * 节点上已选的模型或 ComfyUI 工作流优先，其次是设置里的默认视频模型，再其次是本机 ComfyUI 的默认视频工作流；
 * 都没有时返回空串，由调用方提示去设置，不能退回 config.model（那可能是文本模型）。
 *
 * M7：现状是 use-canvas-storyboard.ts 里的 `effectiveConfig.videoModel || effectiveConfig.model`。
 */
export function resolveStoryboardVideoModel(config: AiConfig, node: CanvasNodeData | undefined): string {
    void node;
    return config.videoModel || config.model;
}

export type ComfyUIVideoSignals = {
    referenceImageCount?: number;
    referenceVideoCount?: number;
    videoEditOperation?: string;
};

/**
 * 视频节点没选工作流时，下拉框默认显示的本机 ComfyUI 视频工作流。
 * 应按上游连线推断用途槽位（连了首帧 → 图生视频），再取该槽位的默认工作流。
 *
 * M8：现状是 defaultComfyUIModelOption(config, "video")，固定优先文生视频槽位。
 */
export function defaultComfyUIVideoOption(config: AiConfig, signals: ComfyUIVideoSignals): string {
    void signals;
    return defaultComfyUIModelOption(config, "video");
}

/**
 * 分镜行和视频节点绑定、或行的秒数改动后，要同步到视频节点的秒数。
 * 节点秒数为空、或仍等于改动前行的秒数（用户没手动改过）时同步；用户手动改过就不动。
 *
 * M8：现状不同步，节点没写秒数时生成取全局默认 6 秒。
 */
export function storyboardVideoSecondsPatch(previousRow: StoryboardRow | undefined, row: StoryboardRow, node: CanvasNodeData): Partial<CanvasNodeMetadata> {
    void previousRow;
    void row;
    void node;
    return {};
}
