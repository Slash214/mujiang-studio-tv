import { H3_ALLROUND_WORKFLOW_ID, defaultWorkflowIdForSlot, pluginModelId, readComfyUISettings, resolveVideoUsageSlot, workflowIdFromPluginModel, isPluginModelId, type VideoSlotSignals } from "@/mujiang/comfyui/contract";
import { syncBoundStoryboardTargetsForRows } from "@/lib/canvas/canvas-storyboard-materializer";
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

/** 保留节点模型。未选择时，首帧优先匹配图生视频槽，普通镜头使用工作区视频默认值。 */
export function resolveStoryboardVideoModel(config: AiConfig, node: CanvasNodeData | undefined, startFrame = node?.metadata?.videoStartFrameNodeId): string {
    const explicit = usableVideoModel(config, node?.metadata?.model);
    const candidate = explicit || usableVideoModel(config, config.videoModel);
    const settings = readComfyUISettings(config);
    const slot = settings.workflows.find((item) => item.workflowId === workflowIdFromPluginModel(candidate))?.usageSlot;
    if (startFrame && (!explicit || slot === "video_t2v")) {
        return defaultComfyUIVideoOption(config, { referenceImageCount: 1 }) || candidate;
    }
    if (!startFrame && !explicit && slot === "video_i2v") return defaultComfyUIVideoOption(config, {});
    return candidate || defaultComfyUIVideoOption(config, {});
}

export function storyboardGenerationModel(config: AiConfig, node: CanvasNodeData | undefined, mode: string) {
    if (mode !== "video" || node?.metadata?.workflowKind !== "shot") return node?.metadata?.model;
    const explicit = node.metadata.model;
    if (explicit && !isPluginModelId(explicit)) return explicit;
    return resolveStoryboardVideoModel(config, node) || explicit;
}

/**
 * 视频节点没选工作流时，下拉框默认显示的本机 ComfyUI 视频工作流。
 * 按上游连线推断用途槽位（连了首帧 → 图生视频），再取该槽位的默认工作流，编码成 mujiang-comfyui::<workflowId>。
 * ComfyUI 未启用、没有地址、或该槽没有工作流时返回空串。
 */
export function defaultComfyUIVideoOption(config: AiConfig, signals: VideoSlotSignals): string {
    const settings = readComfyUISettings(config);
    if (!settings.enabled || !settings.baseUrl.trim()) return "";
    const referenceId = defaultWorkflowIdForSlot(settings, "video_r2v");
    const fields = settings.workflows.find((item) => item.workflowId === referenceId)?.fields;
    const supports = (source: string) => fields?.some((field) => field.source === source && field.enabled !== false);
    const slot = resolveVideoUsageSlot({ ...signals, r2vSupports: signals.r2vSupports ?? {
        video: supports("referenceVideo"), audio: supports("referenceAudio"),
    } });
    const workflowId = defaultWorkflowIdForSlot(settings, slot);
    return pluginModelId(workflowId);
}

/**
 * 分镜行和视频节点绑定、或行的秒数改动后，要同步到视频节点的秒数。
 * 节点秒数为空、或仍等于改动前行的秒数（用户没手动改过）时同步；用户手动改过就不动。
 */
export function storyboardVideoSecondsPatch(previousRow: StoryboardRow | undefined, row: StoryboardRow, node: CanvasNodeData): Partial<CanvasNodeMetadata> {
    const seconds = node.metadata?.seconds;
    if (seconds && (!previousRow || Number(seconds) !== previousRow.durationSeconds)) return {};
    return Number(seconds) === row.durationSeconds ? {} : { seconds: String(row.durationSeconds) };
}

export function storyboardVideoSettings(config: AiConfig, node: CanvasNodeData | undefined, row: StoryboardRow) {
    const patch = storyboardVideoNodePatch(node, row);
    return { ...patch, model: row.videoModel || resolveStoryboardVideoModel(config, node, patch.videoStartFrameNodeId) };
}

export function storyboardVideoNodePatch(node: CanvasNodeData | undefined, row: StoryboardRow) {
    const allround = workflowIdFromPluginModel(row.videoModel || node?.metadata?.model) === H3_ALLROUND_WORKFLOW_ID;
    const referenceIds = (row.assetBindings ?? []).filter(binding => binding.role !== "motion").map(binding => binding.nodeId);
    const frame = [node?.metadata?.videoStartFrameNodeId, row.imageNodeId].find(id => id && (!allround || !referenceIds.includes(id)));
    return {
        ...(row.videoModel ? { model: row.videoModel } : {}),
        videoStartFrameNodeId: frame,
        videoEditOperation: frame ? "image_to_video" as const
            : allround && referenceIds.length ? "reference_to_video" as const : node?.metadata?.videoEditOperation || "text_to_video" as const,
        seconds: node?.metadata?.seconds || String(row.durationSeconds),
    };
}

export function syncStoryboardRows(...args: Parameters<typeof syncBoundStoryboardTargetsForRows>) {
    const synced = syncBoundStoryboardTargetsForRows(...args);
    const [, previousRows, rows] = args;
    const previousById = new Map(previousRows.map((row) => [row.id, row]));
    const bound = new Map(rows.filter((row) => row.videoNodeId).map((row) => [row.videoNodeId, row]));
    const nodes = synced.nodes.map((node) => {
        const row = bound.get(node.id);
        if (!row || node.type !== "video") return node;
        const previous = previousById.get(row.id);
        const patch = storyboardVideoSecondsPatch(previous?.videoNodeId === node.id ? previous : undefined, row, node);
        return patch.seconds ? { ...node, metadata: { ...node.metadata, ...patch } } : node;
    });
    return { ...synced, nodes };
}
