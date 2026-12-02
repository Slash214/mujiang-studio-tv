import type { CanvasNodeData, ScenePackDirection } from "@/types/canvas";
import { angleMetadata, masterMembership } from "./submit";

/** 「归入已有图」里用户给一张画布图指定的角度。 */
export type ScenePackPick = { nodeId: string; label: string; direction?: ScenePackDirection };
export type ScenePackMove = { nodeId: string; title: string; from: string };

/** 方向选项与生成页签、方位图共用同一套包内方向值。 */
export const SCENE_PACK_DIRECTION_OPTIONS: Array<{ value: ScenePackDirection; label: string }> = [
    { value: "S", label: "反打" },
    { value: "W", label: "左侧" },
    { value: "E", label: "右侧" },
    { value: "top", label: "俯视" },
];

/** 按图名猜默认方向，用户可在列表里改。 */
export function guessScenePackDirection(title: string): ScenePackDirection | undefined {
    if (/俯视|顶视|鸟瞰|overhead|top.?down/i.test(title)) return "top";
    if (/反打|回看|回望|reverse/i.test(title)) return "S";
    if (/左侧|左面|左边/.test(title)) return "W";
    if (/右侧|右面|右边/.test(title)) return "E";
    return undefined;
}

/** 可归入的图：同类型、有图；别的包的母版不列出，以免把整组角度图挂空。 */
export function scenePackAssignCandidates(master: CanvasNodeData, nodes: CanvasNodeData[]) {
    return nodes.filter(node => node.id !== master.id && node.type === master.type && node.metadata?.scenePack?.role !== "master"
        && (node.metadata?.storageKey || node.metadata?.content));
}

/** 这张图当前归属的其他场景包（母版标题）；不属于任何包或已在目标包时返回 undefined。 */
export function scenePackOwnerLabel(node: CanvasNodeData, master: CanvasNodeData, nodes: CanvasNodeData[]) {
    const targetPackId = master.metadata?.scenePack?.role === "master" ? master.metadata.scenePack.packId : undefined;
    const pack = node.metadata?.scenePack;
    const masterId = node.metadata?.sceneMasterId;
    if (pack ? pack.packId === targetPackId : !masterId || masterId === master.id) return undefined;
    if (pack) {
        const owner = nodes.find(item => item.metadata?.scenePack?.role === "master" && item.metadata.scenePack.packId === pack.packId);
        if (owner) return owner.metadata?.scenePack?.label || owner.title;
    }
    return nodes.find(item => item.id === masterId)?.title || "另一个场景包";
}

/** 已属于别的包的图：确认前要提示「将从 X 移到 Y」。 */
export function scenePackMoves(master: CanvasNodeData, nodes: CanvasNodeData[], picks: ScenePackPick[]): ScenePackMove[] {
    const byId = new Map(nodes.map(node => [node.id, node]));
    return picks.flatMap(pick => {
        const node = byId.get(pick.nodeId);
        const from = node && scenePackOwnerLabel(node, master, nodes);
        return node && from ? [{ nodeId: node.id, title: node.title, from }] : [];
    });
}

/**
 * 把画布上已有的图归入母版的场景包：母版没有包号时先建包，
 * 每张图写入与生成页签相同的 angleMetadata（scenePack + sceneMasterId + sceneDirection）。
 */
export function applyScenePackAssignment(master: CanvasNodeData, nodes: CanvasNodeData[], picks: ScenePackPick[]) {
    const pack = masterMembership(nodes.find(node => node.id === master.id) ?? master);
    const byId = new Map(picks.map(pick => [pick.nodeId, pick]));
    return nodes.map(node => {
        if (node.id === master.id) return { ...node, metadata: { ...node.metadata, scenePack: pack } };
        const pick = byId.get(node.id);
        return pick ? { ...node, metadata: { ...node.metadata, ...angleMetadata(master.id, pack.packId, pick.label.trim(), pick.direction) } } : node;
    });
}
