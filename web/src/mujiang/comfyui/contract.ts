// 幕匠 ComfyUI 插件前端合同。插件 README 约定：工作流写在工作区模型配置的
// comfyUI.workflows，画布只存普通模型 ID「mujiang-comfyui::<workflowId>」。
import { decodeChannelModel, encodeChannelModel, type AiConfig } from "@/stores/use-config-store";

import { COMFYUI_PLUGIN_CHANNEL_ID } from "@/lib/plugin-managed-channel";
export { COMFYUI_PLUGIN_CHANNEL_ID };
export const COMFYUI_PLUGIN_INTERFACE = "mujiang-comfyui";
export const COMFYUI_PLUGIN_OPTIONS_KEY = "mujiang-comfyui";
export const H3_ALLROUND_WORKFLOW_ID = "全能 H3 · T8";
export const H3_QUALITY_MODES = [
    { value: "fast480", label: "480p 快速" },
    { value: "direct720", label: "720p 直出" },
    { value: "refine720", label: "480p→720p 二采" },
] as const;
export type H3QualityMode = (typeof H3_QUALITY_MODES)[number]["value"];
export const DEFAULT_H3_QUALITY_MODE: H3QualityMode = "refine720";

export const COMFYUI_DEFAULT_BASE_URL = "http://127.0.0.1:8188";

export type ComfyCapability = "image" | "video" | "audio";

export type WorkflowUsageSlot =
    | "image_t2i"
    | "image_ref"
    | "image_edit"
    | "video_t2v"
    | "video_i2v"
    | "video_fl2v"
    | "video_r2v"
    | "video_v2v"
    | "video_rv2v";

export const WORKFLOW_USAGE_SLOTS: WorkflowUsageSlot[] = [
    "image_t2i",
    "image_ref",
    "image_edit",
    "video_t2v",
    "video_i2v",
    "video_fl2v",
    "video_r2v",
    "video_v2v",
    "video_rv2v",
];

export const WORKFLOW_USAGE_SLOT_OPTIONS: Array<{
    value: WorkflowUsageSlot;
    label: string;
    shortLabel: string;
    capability: ComfyCapability;
    hint: string;
    group: "image" | "video";
}> = [
    { value: "image_t2i", label: "文生图", shortLabel: "T2I", capability: "image", hint: "仅提示词出图", group: "image" },
    { value: "image_ref", label: "参考图生图", shortLabel: "Ref", capability: "image", hint: "风格或构图参考图", group: "image" },
    { value: "image_edit", label: "图片编辑", shortLabel: "Edit", capability: "image", hint: "局部重绘、遮罩编辑", group: "image" },
    { value: "video_t2v", label: "文生视频", shortLabel: "T2V", capability: "video", hint: "只有提示词", group: "video" },
    { value: "video_i2v", label: "图生视频", shortLabel: "I2V", capability: "video", hint: "ComfyUI · IV2", group: "video" },
    { value: "video_fl2v", label: "首尾帧生视频", shortLabel: "FL2V", capability: "video", hint: "首帧和尾帧", group: "video" },
    { value: "video_r2v", label: "参考主体生视频", shortLabel: "R2V", capability: "video", hint: "多张参考图", group: "video" },
    { value: "video_v2v", label: "视频转视频", shortLabel: "V2V", capability: "video", hint: "参考视频", group: "video" },
    { value: "video_rv2v", label: "参考改视频", shortLabel: "RV2V", capability: "video", hint: "参考图加参考视频", group: "video" },
];

/** MVP 默认工作流面板和默认视频模型只使用这三个槽，对应 presets.json 的三份工作流。 */
export const MVP_VIDEO_WORKFLOWS = [
    { usageSlot: "video_i2v", workflowId: "IV2-图生视频" },
    { usageSlot: "video_t2v", workflowId: "T2V-文生视频" },
    { usageSlot: "video_r2v", workflowId: "fasth3-omni-r2v-8step" },
] as const;

export function isMvpVideoUsageSlot(slot: string | undefined): slot is (typeof MVP_VIDEO_WORKFLOWS)[number]["usageSlot"] {
    return MVP_VIDEO_WORKFLOWS.some((item) => item.usageSlot === slot);
}

export type WorkflowField = {
    nodeId: string;
    classType?: string;
    fieldName: string;
    fieldValue?: unknown;
    fieldType?: string;
    label?: string;
    enabled?: boolean;
    source?: string;
    sourceIndex?: number;
    imageOrder?: number;
    required?: boolean;
    randomEnabled?: boolean;
    sourceAutomatic?: boolean;
    options?: unknown[];
    min?: unknown;
    max?: unknown;
    step?: unknown;
};

export type ComfyWorkflow = {
    kind?: "workflow";
    workflowId: string;
    title?: string;
    capability?: ComfyCapability;
    usageSlot?: WorkflowUsageSlot;
    qualityMode?: H3QualityMode;
    workflowJson?: Record<string, unknown>;
    fields?: WorkflowField[];
};

export type ComfyUISettings = {
    enabled: boolean;
    baseUrl: string;
    capability: ComfyCapability;
    workflowId: string;
    workflows: ComfyWorkflow[];
    defaultWorkflows: Partial<Record<WorkflowUsageSlot, string>>;
};

export const emptyComfyUISettings = (): ComfyUISettings => ({
    enabled: false,
    baseUrl: COMFYUI_DEFAULT_BASE_URL,
    capability: "image",
    workflowId: "",
    workflows: [],
    defaultWorkflows: {},
});

const SLOT_SET = new Set<string>(WORKFLOW_USAGE_SLOTS);

export function capabilityFromUsageSlot(slot: WorkflowUsageSlot | string | undefined): ComfyCapability {
    if (typeof slot === "string" && slot.startsWith("video_")) return "video";
    if (slot === "audio") return "audio";
    return "image";
}

export function normalizeUsageSlot(value: unknown, fallback: ComfyCapability = "image"): WorkflowUsageSlot | undefined {
    const raw = String(value || "").trim().toLowerCase();
    if (raw === "video_ref" || raw === "r2v") return "video_r2v";
    if (raw === "t2v") return "video_t2v";
    if (raw === "i2v") return "video_i2v";
    if (raw === "fl2v") return "video_fl2v";
    if (raw === "v2v") return "video_v2v";
    if (raw === "rv2v") return "video_rv2v";
    if (SLOT_SET.has(raw)) return raw as WorkflowUsageSlot;
    if (raw === "video" || fallback === "video") return "video_t2v";
    if (raw === "image" || fallback === "image") return "image_t2i";
    return undefined;
}

export function usageSlotLabel(slot: WorkflowUsageSlot | string | undefined) {
    const normalized = normalizeUsageSlot(slot);
    return WORKFLOW_USAGE_SLOT_OPTIONS.find((item) => item.value === normalized)?.label || "";
}

export function pluginModelId(workflowId: string) {
    const id = workflowId.trim();
    return id ? encodeChannelModel(COMFYUI_PLUGIN_CHANNEL_ID, id) : "";
}

export function workflowIdFromPluginModel(model: string | undefined) {
    const decoded = model ? decodeChannelModel(model.trim()) : null;
    if (!decoded || decoded.channelId !== COMFYUI_PLUGIN_CHANNEL_ID) return undefined;
    return decoded.model.trim() || undefined;
}

export function allroundImageOrder<T extends { id: string; sourceNodeId?: string }>(images: T[], startFrameId: unknown): T[] {
    if (!startFrameId) return images;
    const index = images.findIndex(image => image.id === startFrameId || image.sourceNodeId === startFrameId);
    if (index < 0) throw new Error("全能 H3 的首帧没有连到当前节点，请重新绑定首帧");
    return index === 0 ? images : [images[index], ...images.slice(0, index), ...images.slice(index + 1)];
}

export function isPluginModelId(model: string | undefined) {
    return Boolean(workflowIdFromPluginModel(model));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    return value as Record<string, unknown>;
}

function readWorkflow(value: unknown): ComfyWorkflow | undefined {
    const raw = asRecord(value);
    if (!raw) return undefined;
    const workflowId = String(raw.workflowId || "").trim();
    if (!workflowId) return undefined;
    const capability = raw.capability === "video" || raw.capability === "audio" || raw.capability === "image" ? raw.capability : undefined;
    const usageSlot = normalizeUsageSlot(raw.usageSlot, capability || "image");
    const fields = Array.isArray(raw.fields) ? raw.fields.flatMap((item) => {
        const field = asRecord(item);
        if (!field) return [];
        const nodeId = String(field.nodeId || "").trim();
        const fieldName = String(field.fieldName || "").trim();
        if (!nodeId || !fieldName) return [];
        return [{ ...field, nodeId, fieldName } as WorkflowField];
    }) : undefined;
    return {
        kind: "workflow",
        workflowId,
        title: typeof raw.title === "string" ? raw.title : workflowId,
        capability: capability || (usageSlot ? capabilityFromUsageSlot(usageSlot) : "image"),
        usageSlot,
        qualityMode: H3_QUALITY_MODES.find(({ value }) => value === raw.qualityMode)?.value,
        workflowJson: asRecord(raw.workflowJson),
        fields,
    };
}

export function readComfyUISettings(config: AiConfig | undefined | null): ComfyUISettings {
    const raw = asRecord((config as { comfyUI?: unknown } | undefined)?.comfyUI);
    if (!raw) return emptyComfyUISettings();
    const workflows = (Array.isArray(raw.workflows) ? raw.workflows : []).flatMap((item) => {
        const workflow = readWorkflow(item);
        return workflow ? [workflow] : [];
    });
    const known = new Set(workflows.map((item) => item.workflowId));
    const defaultWorkflows: Partial<Record<WorkflowUsageSlot, string>> = {};
    const defaults = asRecord(raw.defaultWorkflows);
    if (defaults) {
        for (const [key, value] of Object.entries(defaults)) {
            const slot = normalizeUsageSlot(key);
            const id = String(value || "").trim();
            if (slot && known.has(id)) defaultWorkflows[slot] = id;
        }
    }
    const capability = raw.capability === "video" || raw.capability === "audio" ? raw.capability : "image";
    return {
        enabled: raw.enabled === true,
        baseUrl: typeof raw.baseUrl === "string" && raw.baseUrl.trim() ? raw.baseUrl.trim() : COMFYUI_DEFAULT_BASE_URL,
        capability,
        workflowId: String(raw.workflowId || "").trim(),
        workflows,
        defaultWorkflows,
    };
}

export type VideoSlotSignals = {
    references?: readonly { kind: "Picture" | "Subject" | "Video" | "Audio" }[];
    hasStartFrame?: boolean;
    /** Picture candidates only. Callers with typed assets should pass references. */
    referenceImageCount?: number;
    referenceVideoCount?: number;
    referenceAudioCount?: number;
    videoEditOperation?: string;
    i2vSupportsSubjects?: boolean;
    r2vSupports?: { video?: boolean; audio?: boolean };
};

type VideoRoute = { slot: Extract<WorkflowUsageSlot, `video_${string}`>; mode_reason: string; ignoreSubjects?: boolean };

export function resolveVideoUsage(signals: VideoSlotSignals): VideoRoute {
    const refs = signals.references;
    const count = (kind: NonNullable<typeof refs>[number]["kind"]) => refs?.filter((ref) => ref.kind === kind).length;
    const pictures = count("Picture") ?? signals.referenceImageCount ?? 0;
    const subjects = count("Subject") ?? 0;
    const videos = count("Video") ?? signals.referenceVideoCount ?? 0;
    const audios = count("Audio") ?? signals.referenceAudioCount ?? 0;
    if (signals.hasStartFrame || pictures === 1) {
        const ignoreSubjects = subjects > 0 && !signals.i2vSupportsSubjects;
        return { slot: "video_i2v", ignoreSubjects, mode_reason: ignoreSubjects
            ? "首帧优先使用 IV2；当前工作流不支持附加身份参考，已忽略 Subject。"
            : "使用首帧图进行 IV2 生成。" };
    }
    if (subjects || pictures > 1) return { slot: "video_r2v", mode_reason: "使用参考素材保持主体或画面一致性。" };
    if (videos || audios) {
        if ((videos && !signals.r2vSupports?.video) || (audios && !signals.r2vSupports?.audio)) {
            throw new Error("当前参考工作流不支持所选音视频素材，请补首帧或参考图。");
        }
        return { slot: "video_r2v", mode_reason: "参考工作流支持所选音视频素材。" };
    }
    const operation = signals.videoEditOperation?.trim().toLowerCase() || "";
    const operations: Record<string, VideoRoute["slot"]> = {
        fl2v: "video_fl2v", first_last_to_video: "video_fl2v", first_last_frame: "video_fl2v",
        r2v: "video_r2v", reference_to_video: "video_r2v", video_ref: "video_r2v",
        v2v: "video_v2v", video_to_video: "video_v2v",
        rv2v: "video_rv2v", reference_video_to_video: "video_rv2v",
        i2v: "video_i2v", image_to_video: "video_i2v", extend: "video_i2v",
    };
    const slot = Object.hasOwn(operations, operation) ? operations[operation] : "video_t2v";
    return { slot, mode_reason: slot === "video_t2v" ? "无绑定参考，使用文生视频。" : "使用指定的视频操作。" };
}

export function resolveVideoUsageSlot(signals: VideoSlotSignals) {
    return resolveVideoUsage(signals).slot;
}

export function defaultWorkflowIdForSlot(settings: ComfyUISettings, slot: WorkflowUsageSlot) {
    const preferred = String(settings.defaultWorkflows[slot] || "").trim();
    if (preferred && settings.workflows.some((item) => item.workflowId === preferred)) return preferred;
    return settings.workflows.find((item) => item.usageSlot === slot)?.workflowId || "";
}

export function pluginModelLabel(workflow: ComfyWorkflow) {
    const title = workflow.title?.trim() || workflow.workflowId;
    return `ComfyUI · ${title}`;
}
