import { cinematicStoryboardColumns, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { normalizeStoryboardAssetBindings } from "@/lib/canvas/canvas-storyboard-assets";
import type { GenerationTask } from "@/services/api/task-center";
import { CanvasNodeType, type CanvasNodeData, type StoryboardAssetBinding, type StoryboardCharacterReference, type StoryboardRow } from "@/types/canvas";

export const STORYBOARD_RESULT_PARSE_ERROR = "分镜结果解析失败：模型没有返回可用的分镜表，请重新拆分或换一个文本模型";
export const STORYBOARD_RESULT_EMPTY_ERROR = "分镜任务没有返回镜头行";

type RawStoryboard = { title?: unknown; rows?: unknown };
type RawRow = Record<string, unknown>;

const TEXT_FIELDS = [
    "plotDescription", "dialogue", "narrativeIntent", "viewerPOV", "performanceBlocking", "shotSize", "emotion",
    "lightingAndAtmosphere", "audioEffects", "camera", "motion", "timeBeats", "imageGenerationPrompt",
    "videoMotionPrompt", "continuityOut", "negativePrompt",
] as const;

function jsonObject(text: string): unknown {
    const inner = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
    try {
        return JSON.parse(inner);
    } catch {
        // 模型偶发在 JSON 前后混入解释文字：按首尾大括号截取再试一次。
        const start = inner.indexOf("{");
        const end = inner.lastIndexOf("}");
        if (start < 0 || end <= start) return undefined;
        try {
            return JSON.parse(inner.slice(start, end + 1));
        } catch {
            return undefined;
        }
    }
}

function storyboardPayload(value: unknown, depth = 0): RawStoryboard | undefined {
    if (Array.isArray(value)) return { rows: value };
    if (!value || typeof value !== "object" || depth > 2) return undefined;
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.rows)) return record;
    if (Array.isArray(record.shots)) return { title: record.title, rows: record.shots };
    if (record.storyboard) return storyboardPayload(record.storyboard, depth + 1);
    // 文本任务的 result_json 外层是 {mode, reasoning, text}，分镜表在 text 的内层 JSON 字符串里。
    if (typeof record.text === "string") return storyboardPayload(jsonObject(record.text), depth + 1);
    return undefined;
}

function text(value: unknown): string {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) return value.map(text).filter(Boolean).join("；");
    return "";
}

function textList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(text).filter(Boolean);
    const single = text(value);
    return single ? [single] : [];
}

function characters(value: unknown): StoryboardCharacterReference[] {
    const items = typeof value === "string" ? value.split(/[、，,／/]/) : Array.isArray(value) ? value : [];
    return items.flatMap((item): StoryboardCharacterReference[] => {
        if (typeof item === "string") return item.trim() ? [{ characterName: item.trim() }] : [];
        if (!item || typeof item !== "object") return [];
        const record = item as Record<string, unknown>;
        const characterName = text(record.characterName ?? record.name);
        if (!characterName) return [];
        return [{
            characterName,
            ...(text(record.characterAssetId) ? { characterAssetId: text(record.characterAssetId) } : {}),
            ...(text(record.characterVersionId) ? { characterVersionId: text(record.characterVersionId) } : {}),
            ...(text(record.characterDescription) ? { characterDescription: text(record.characterDescription) } : {}),
        }];
    });
}

function duration(value: unknown) {
    const seconds = Math.round(Number.parseFloat(text(value)));
    return Number.isFinite(seconds) && seconds > 0 ? Math.min(60, seconds) : 6;
}

/** 模型返回的一行转成表格行。行 ID 由任务和行号决定，同一个结果多次落到节点上时行 ID 不变。 */
function storyboardRow(raw: unknown, index: number, idSeed: string): StoryboardRow {
    const row = (raw && typeof raw === "object" ? raw : {}) as RawRow;
    const fields = Object.fromEntries(TEXT_FIELDS.map((key) => [key, text(row[key])]));
    return createStoryboardRow(index + 1, {
        ...fields,
        id: `shot-${idSeed}-${index + 1}`,
        durationSeconds: duration(row.durationSeconds),
        characters: characters(row.characters),
        mustHave: textList(row.mustHave).slice(0, 3),
        optionalDetails: textList(row.optionalDetails),
        assetBindings: normalizeStoryboardAssetBindings(Array.isArray(row.assetBindings) ? row.assetBindings as StoryboardAssetBinding[] : undefined),
        status: "idle",
    });
}

/** 解析分镜任务的结果（result_json 或已经落进节点的正文）。解析不出镜头行时抛出可直接展示的错误。 */
export function parseStoryboardResult(raw: string, idSeed: string): { title?: string; rows: StoryboardRow[] } {
    const payload = storyboardPayload(jsonObject(raw));
    if (!payload) throw new Error(raw.trim() ? STORYBOARD_RESULT_PARSE_ERROR : STORYBOARD_RESULT_EMPTY_ERROR);
    const rows = Array.isArray(payload.rows) ? payload.rows : [];
    if (!rows.length) throw new Error(STORYBOARD_RESULT_EMPTY_ERROR);
    return { title: text(payload.title) || undefined, rows: rows.map((row, index) => storyboardRow(row, index, idSeed)) };
}

export function storyboardRowsFromTask(task: GenerationTask) {
    return parseStoryboardResult(task.resultJson || "", task.id || `${Date.now()}`);
}

/** 把解析好的镜头写进分镜节点；节点保持分镜脚本类型，正文清空，避免下次再被重复解析。 */
export function applyStoryboardResultToNode(node: CanvasNodeData, result: { title?: string; rows: StoryboardRow[] }): CanvasNodeData {
    return {
        ...node,
        type: CanvasNodeType.Script,
        title: result.title || node.title,
        metadata: {
            ...node.metadata,
            content: undefined,
            richText: undefined,
            status: "success",
            errorDetails: undefined,
            storyboard: {
                rows: result.rows,
                visibleColumns: cinematicStoryboardColumns(node.metadata?.storyboard?.visibleColumns),
                referenceNodeIds: node.metadata?.storyboard?.referenceNodeIds || [],
            },
        },
    };
}

function isStoryboardNode(node: CanvasNodeData) {
    return node.type === CanvasNodeType.Script || (node.type === CanvasNodeType.Text && Boolean(node.metadata?.storyboard));
}

/**
 * 后端绑定文本任务时只把模型正文写进 metadata.content，分镜表没有展开成镜头行。
 * 分镜节点上留着正文时，在这里解析成镜头行；解析不了就把节点标成失败并提示原因。
 */
export function repairStoryboardNodeFromContent(node: CanvasNodeData): CanvasNodeData {
    const content = node.metadata?.content;
    if (!isStoryboardNode(node) || typeof content !== "string" || !content.trim()) return node;
    try {
        return applyStoryboardResultToNode(node, parseStoryboardResult(content, node.metadata?.taskId || node.id));
    } catch (error) {
        const details = error instanceof Error ? error.message : STORYBOARD_RESULT_PARSE_ERROR;
        if (node.metadata?.status === "error" && node.metadata.errorDetails === details) return node;
        return { ...node, type: CanvasNodeType.Script, metadata: { ...node.metadata, status: "error", errorDetails: details } };
    }
}

export function repairStoryboardNodes(nodes: CanvasNodeData[]): CanvasNodeData[] {
    let changed = false;
    const next = nodes.map((node) => {
        const repaired = repairStoryboardNodeFromContent(node);
        changed ||= repaired !== node;
        return repaired;
    });
    return changed ? next : nodes;
}
