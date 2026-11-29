// 幕匠：分镜表批量生成视频时的模型和秒数取值（M7、M8）。
// 修复排在 T1 之后，设计见 docs/mujiang/设计-M6-M9.md。
// 路线 B 的模型 ID 是 mujiang-comfyui::<workflowId>。
import { defaultWorkflowIdForSlot, pluginModelId, readComfyUISettings, resolveVideoUsageSlot } from "@/mujiang/comfyui/contract";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata, StoryboardRow } from "@/types/canvas";

function trimmedModel(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

/** 文本模型不能当视频模型用。空串、以及等于 config.model / config.textModel 的候选都跳过。 */
function usableVideoModel(config: AiConfig, value: unknown): string {
    const model = trimmedModel(value);
    if (!model) return "";
    const blocked = [trimmedModel(config.model), trimmedModel(config.textModel)];
    return blocked.includes(model) ? "" : model;
}

/**
 * 分镜表「生成视频」批量提交时，某个镜头视频节点实际要用的模型。
 * 节点 metadata.model 优先（路线 B 为 mujiang-comfyui::<workflowId>），其次是设置里的 videoModel，
 * 再其次是本机 ComfyUI 文生视频槽的默认工作流。不读 workflowProvider / comfyUIWorkflowId。
 * 等于 config.model 或 config.textModel 的候选跳过，不能退回文本模型。
 */
export function resolveStoryboardVideoModel(config: AiConfig, node: CanvasNodeData | undefined): string {
    return usableVideoModel(config, node?.metadata?.model)
        || usableVideoModel(config, config.videoModel)
        || usableVideoModel(config, defaultComfyUIVideoOption(config, {}));
}

export type ComfyUIVideoSignals = {
    referenceImageCount?: number;
    referenceVideoCount?: number;
    videoEditOperation?: string;
};

/**
 * 视频节点没选工作流时，下拉框默认显示的本机 ComfyUI 视频工作流。
 * 按上游连线推断用途槽位（连了首帧 → 图生视频），再取该槽位的默认工作流，编码成 mujiang-comfyui::<workflowId>。
 * ComfyUI 未启用、没有地址、或该槽没有工作流时返回空串。
 */
export function defaultComfyUIVideoOption(config: AiConfig, signals: ComfyUIVideoSignals): string {
    const settings = readComfyUISettings(config);
    if (!settings.enabled || !settings.baseUrl.trim()) return "";
    const slot = resolveVideoUsageSlot(signals);
    const workflowId = defaultWorkflowIdForSlot(settings, slot);
    return pluginModelId(workflowId);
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
