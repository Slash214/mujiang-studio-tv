// 工作流 JSON 与字段绑定。自动绑定只在导入时跑；sourceAutomatic === false 的字段是用户改过的，不能再覆盖。
import {
    capabilityFromUsageSlot,
    type ComfyWorkflow,
    type WorkflowField,
    type WorkflowUsageSlot,
} from "./contract";

export const WORKFLOW_FIELD_SOURCE_OPTIONS: Array<{ value: string; label: string }> = [
    { value: "", label: "不绑定" },
    { value: "prompt", label: "提示词" },
    { value: "referenceImage", label: "参考图" },
    { value: "referenceVideo", label: "参考视频" },
    { value: "referenceAudio", label: "参考音频" },
    { value: "mask", label: "遮罩" },
    { value: "videoSeconds", label: "时长" },
    { value: "aspectRatio", label: "比例" },
    { value: "width", label: "宽度" },
    { value: "height", label: "高度" },
    { value: "vquality", label: "清晰度" },
    { value: "size", label: "尺寸" },
    { value: "count", label: "数量" },
];

const OUTPUT_CLASS_TYPES = new Set(["SaveVideo", "SaveImage", "CreateVideo"]);
const DISABLED_FIELD_NAMES = new Set(["timeline_data", "task_type"]);

type ApiNode = { id: string; classType: string; inputs: Record<string, unknown> };

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isApiNode(value: unknown): value is { class_type: string; inputs: Record<string, unknown> } {
    if (!isRecord(value)) return false;
    return typeof value.class_type === "string" && value.class_type.trim().length > 0 && isRecord(value.inputs);
}

/** 读取 ComfyUI Save (API Format)。编辑器格式（带 nodes 数组）和坏 JSON 会抛中文错误。 */
export function readWorkflowJson(raw: string): Record<string, unknown> {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch {
        throw new Error("工作流 JSON 无法解析。");
    }
    if (!isRecord(parsed)) {
        throw new Error("工作流 JSON 无法解析。请使用 Save (API Format) 导出。");
    }
    if (Array.isArray(parsed.nodes)) {
        throw new Error("这是 ComfyUI 编辑器格式，请改用 Save (API Format) 导出后再导入。");
    }
    for (const value of Object.values(parsed)) {
        if (!isApiNode(value)) {
            throw new Error("工作流不是 API 格式。请使用 Save (API Format) 导出。");
        }
    }
    return parsed;
}

function compareNodeId(a: string, b: string) {
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) return Number(a) - Number(b);
    if (aNumeric) return -1;
    if (bNumeric) return 1;
    return a.localeCompare(b);
}

function compareFields(a: WorkflowField, b: WorkflowField) {
    return compareNodeId(a.nodeId, b.nodeId) || a.fieldName.localeCompare(b.fieldName);
}

function readApiNodes(graph: Record<string, unknown> | undefined): ApiNode[] {
    if (!graph) return [];
    return Object.entries(graph).flatMap(([id, value]) => {
        if (!isApiNode(value)) return [];
        return [{ id, classType: value.class_type, inputs: value.inputs as Record<string, unknown> }];
    }).sort((a, b) => compareNodeId(a.id, b.id));
}

function isDisabledBinding(field: WorkflowField) {
    return OUTPUT_CLASS_TYPES.has(field.classType || "") || DISABLED_FIELD_NAMES.has(field.fieldName);
}

function isTextEncode(classType: string) {
    return /text[\s_-]*encode/i.test(classType);
}

function isNegativePrompt(field: WorkflowField) {
    return /negative/i.test(field.fieldName) || /negative/i.test(field.classType || "");
}

function collectFields(nodes: ApiNode[]): WorkflowField[] {
    const fields: WorkflowField[] = [];
    for (const node of nodes) {
        for (const [fieldName, fieldValue] of Object.entries(node.inputs)) {
            if (Array.isArray(fieldValue)) continue;
            fields.push({ nodeId: node.id, classType: node.classType, fieldName, fieldValue, enabled: true });
        }
    }
    return fields;
}

function bindPrompt(fields: WorkflowField[]) {
    const usable = fields.filter((field) => !isDisabledBinding(field));
    const chosen = usable.find((field) => field.classType === "MiniMaxH3Director" && field.fieldName === "global_prompt")
        || usable.find((field) => isTextEncode(field.classType || "") && field.fieldName === "prompt" && !isNegativePrompt(field))
        || usable.find((field) => field.fieldName === "prompt" && !isNegativePrompt(field));
    if (!chosen) return;
    chosen.source = "prompt";
    chosen.enabled = true;
    chosen.sourceAutomatic = true;
}

function bindImages(fields: WorkflowField[], slot: WorkflowUsageSlot | undefined, omni: boolean) {
    const matches = fields
        .filter((field) => !isDisabledBinding(field) && field.classType === "LoadImage" && field.fieldName === "image")
        .sort(compareFields);
    matches.forEach((field, index) => {
        field.source = "referenceImage";
        field.imageOrder = index + 1;
        field.sourceIndex = index;
        field.enabled = true;
        field.required = omni ? false : slot === "image_edit";
        field.sourceAutomatic = true;
    });
}

function videoFieldRank(name: string) {
    const lower = name.toLowerCase();
    if (lower === "video") return 0;
    if (lower === "file") return 1;
    if (lower === "path") return 2;
    if (lower.includes("video")) return 3;
    if (lower.includes("file")) return 4;
    return 5;
}

function bindVideos(fields: WorkflowField[], slot: WorkflowUsageSlot | undefined, omni: boolean) {
    if (slot !== "video_v2v" && slot !== "video_rv2v" && !omni) return;
    const matches = fields.filter((field) => !isDisabledBinding(field) && (field.classType === "VHS_LoadVideo" || field.classType === "LoadVideo") && /video|file|path/i.test(field.fieldName));
    // 一个加载节点只算一个参考视频槽，避免 filename 和 video 把上限数成两倍。
    const chosenByNode = new Map<string, WorkflowField>();
    for (const field of matches) {
        const current = chosenByNode.get(field.nodeId);
        if (!current || videoFieldRank(field.fieldName) < videoFieldRank(current.fieldName)) chosenByNode.set(field.nodeId, field);
    }
    [...chosenByNode.values()].sort(compareFields).forEach((field, index) => {
        field.source = "referenceVideo";
        field.sourceIndex = index;
        field.enabled = true;
        field.required = false;
        field.sourceAutomatic = true;
    });
}

function bindAudios(fields: WorkflowField[], omni: boolean) {
    if (!omni) return;
    const matches = fields
        .filter((field) => !isDisabledBinding(field) && field.classType === "LoadAudio" && field.fieldName === "audio")
        .sort(compareFields);
    matches.forEach((field, index) => {
        field.source = "referenceAudio";
        field.sourceIndex = index;
        field.enabled = true;
        field.required = false;
        field.sourceAutomatic = true;
    });
}

function bindAutomaticSources(fields: WorkflowField[], nodes: ApiNode[], slot: WorkflowUsageSlot | undefined) {
    const omni = nodes.some((node) => node.classType === "MiniMaxH3ReferenceToVideo");
    for (const field of fields) {
        if (isDisabledBinding(field)) continue;
        if (field.fieldName === "seed" || field.fieldName === "noise_seed") {
            field.randomEnabled = true;
            field.enabled = true;
        }
    }
    bindPrompt(fields);
    bindImages(fields, slot, omni);
    bindVideos(fields, slot, omni);
    bindAudios(fields, omni);
    if (omni) {
        for (const field of fields) {
            if (field.source === "referenceImage" || field.source === "referenceVideo") field.required = false;
        }
    }
    for (const field of fields) {
        if (isDisabledBinding(field)) field.enabled = false;
    }
    return fields;
}

function fieldKey(field: WorkflowField) {
    return `${field.nodeId}\n${field.fieldName}`;
}

export function ensureWorkflowFieldBindings(workflow: ComfyWorkflow): ComfyWorkflow {
    const nodes = readApiNodes(workflow.workflowJson);
    const generated = bindAutomaticSources(collectFields(nodes), nodes, workflow.usageSlot);
    const manual = new Map((workflow.fields ?? []).filter((field) => field.sourceAutomatic === false).map((field) => [fieldKey(field), field]));
    const fields = generated.map((field) => {
        const previous = manual.get(fieldKey(field));
        if (!previous) return field;
        return {
            ...field,
            source: previous.source,
            enabled: previous.enabled,
            required: previous.required,
            sourceIndex: previous.sourceIndex,
            imageOrder: previous.imageOrder,
            randomEnabled: previous.randomEnabled,
            sourceAutomatic: false as const,
        };
    });
    return { ...workflow, fields };
}

export function createImportedWorkflow(graph: Record<string, unknown>, input: { workflowId: string; title: string; usageSlot: WorkflowUsageSlot }): ComfyWorkflow {
    const usageSlot = input.usageSlot;
    return ensureWorkflowFieldBindings({
        kind: "workflow",
        workflowId: input.workflowId,
        title: input.title.trim() || input.workflowId,
        usageSlot,
        capability: capabilityFromUsageSlot(usageSlot),
        workflowJson: graph,
    });
}

export function workflowNodeCount(workflow: ComfyWorkflow) {
    return readApiNodes(workflow.workflowJson).length;
}

function isLinkInput(graph: Record<string, unknown> | undefined, nodeId: string, fieldName: string) {
    if (!graph) return false;
    const node = graph[nodeId];
    if (!isApiNode(node)) return false;
    return Array.isArray(node.inputs[fieldName]);
}

/** 编辑器列出的输入：已有字段不再自动绑定；没有字段时才按导入规则生成。 */
export function editableWorkflowFields(workflow: ComfyWorkflow): WorkflowField[] {
    const fields = Array.isArray(workflow.fields) ? workflow.fields : (ensureWorkflowFieldBindings(workflow).fields ?? []);
    return fields.filter((field) => !isLinkInput(workflow.workflowJson, field.nodeId, field.fieldName));
}
