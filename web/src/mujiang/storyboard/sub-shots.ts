import type { CanvasNodeData, StoryboardSubShot } from "@/types/canvas";
import { CanvasNodeType } from "@/types/canvas";

export const SUB_SHOT_SIZES = ["特写", "近景", "中近景", "中景", "全景", "远景"] as const;

const roundTenth = (value: number) => Math.round(value * 10) / 10;

function newSubShotId() {
    return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** 追加一刀：第一刀从 0 开始，之后放在上一刀与行尾的中点，保证仍在本行时长内。 */
export function appendSubShot(subShots: StoryboardSubShot[], durationSeconds: number): StoryboardSubShot[] {
    const last = subShots[subShots.length - 1];
    const startSec = last ? roundTenth((last.startSec + Math.max(durationSeconds, last.startSec)) / 2) : 0;
    return [...subShots, { id: newSubShotId(), startSec, shotSize: "", camera: "", action: "" }];
}

export function updateSubShot(subShots: StoryboardSubShot[], id: string, patch: Partial<StoryboardSubShot>) {
    return subShots.map((item) => (item.id === id ? { ...item, ...patch } : item));
}

export function removeSubShot(subShots: StoryboardSubShot[], id: string) {
    const remaining = subShots.filter((item) => item.id !== id);
    if (subShots[0]?.id === id && remaining.length) remaining[0] = { ...remaining[0], startSec: 0 };
    return remaining;
}

/** 上下移动只交换内容；开始秒数留在原位置，时间轴不会因为排序变成倒序。 */
export function moveSubShot(subShots: StoryboardSubShot[], id: string, direction: -1 | 1) {
    const index = subShots.findIndex((item) => item.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= subShots.length) return subShots;
    const next = [...subShots];
    next[index] = { ...subShots[target], startSec: subShots[index].startSec };
    next[target] = { ...subShots[index], startSec: subShots[target].startSec };
    return next;
}

/** 数据约定：第一刀从 0 秒开始，后一刀开始秒数大于前一刀且小于本行时长。 */
export type SubShotIssue = { kind: "empty" | "conflict"; text: string };

export function subShotIssues(subShots: StoryboardSubShot[] | undefined, durationSeconds: number): SubShotIssue[] {
    if (!subShots?.length) return [];
    const issues: SubShotIssue[] = [];
    const conflict = (text: string) => issues.push({ kind: "conflict", text });
    if (subShots[0].startSec !== 0) conflict("第 1 刀必须从 0 秒开始");
    subShots.forEach((item, index) => {
        const label = `第 ${index + 1} 刀`;
        if (index > 0 && !(item.startSec > subShots[index - 1].startSec)) conflict(`${label}的开始秒数要大于上一刀`);
        if (index > 0 && !(item.startSec < durationSeconds)) conflict(`${label}的开始秒数要小于本行时长 ${durationSeconds} 秒`);
        if (!item.action.trim()) issues.push({ kind: "empty", text: `${label}还没写动作` });
    });
    return issues;
}

type AngleOption = { value: string; label: string };
export type AngleOptionGroup = { label: string; options: AngleOption[] };

const hasImage = (node: CanvasNodeData) => node.type === CanvasNodeType.Image && Boolean(node.metadata?.content || node.metadata?.storageKey);

/** 角度图候选：场景包按包分组排在前面（母版在先），其余有内容的图片放在最后一组。 */
export function angleImageOptionGroups(nodes: CanvasNodeData[]): AngleOptionGroup[] {
    const packs = new Map<string, { label: string; options: Array<AngleOption & { master: boolean }> }>();
    const others: AngleOption[] = [];
    for (const node of nodes) {
        if (!hasImage(node)) continue;
        const pack = node.metadata?.scenePack;
        if (!pack) {
            others.push({ value: node.id, label: node.title || "未命名图片" });
            continue;
        }
        const group = packs.get(pack.packId) ?? { label: "", options: [] };
        const master = pack.role === "master";
        if (master) group.label = node.title || pack.label;
        group.options.push({ value: node.id, label: master ? `母版 · ${node.title || pack.label}` : pack.label || node.title, master });
        packs.set(pack.packId, group);
    }
    const groups: AngleOptionGroup[] = [...packs.entries()].map(([packId, group]) => ({
        label: `场景包 · ${group.label || packId}`,
        options: group.options.sort((a, b) => Number(b.master) - Number(a.master)).map(({ value, label }) => ({ value, label })),
    }));
    if (others.length) groups.push({ label: "其他图片", options: others });
    return groups;
}
