// 幕匠 ComfyUI 插件前端合同。插件 README 约定：工作流写在工作区模型配置的
// comfyUI.workflows，画布只存普通模型 ID「mujiang-comfyui::<workflowId>」。
import { decodeChannelModel, encodeChannelModel, type AiConfig } from "@/stores/use-config-store";

export const COMFYUI_PLUGIN_CHANNEL_ID = "mujiang-comfyui";
export const COMFYUI_PLUGIN_INTERFACE = "mujiang-comfyui";
export const COMFYUI_PLUGIN_OPTIONS_KEY = "mujiang-comfyui";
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
    referenceImageCount?: number;
    referenceVideoCount?: number;
    videoEditOperation?: string;
};

/** 视频节点没选模型时，按连线推断用途槽，再取该槽的默认工作流。 */
export function resolveVideoUsageSlot(signals: VideoSlotSignals): "video_t2v" | "video_i2v" | "video_fl2v" | "video_r2v" | "video_v2v" | "video_rv2v" {
    const operation = String(signals.videoEditOperation || "").trim().toLowerCase();
    if (operation === "fl2v" || operation === "first_last_to_video" || operation === "first_last_frame") return "video_fl2v";
    if (operation === "r2v" || operation === "reference_to_video" || operation === "video_ref") return "video_r2v";
    if (operation === "v2v" || operation === "video_to_video") return "video_v2v";
    if (operation === "rv2v" || operation === "reference_video_to_video") return "video_rv2v";
    if (operation === "i2v" || operation === "image_to_video" || operation === "extend") return "video_i2v";
    if ((signals.referenceVideoCount || 0) > 0 && (signals.referenceImageCount || 0) > 0) return "video_rv2v";
    if ((signals.referenceVideoCount || 0) > 0) return "video_v2v";
    if ((signals.referenceImageCount || 0) > 1) return "video_r2v";
    if ((signals.referenceImageCount || 0) > 0) return "video_i2v";
    return "video_t2v";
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
