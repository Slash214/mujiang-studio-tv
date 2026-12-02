import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";

export const maxContinuityShots = 4;

export function adjacentShots(rows: StoryboardRow[], selected: string[]) {
    const ids = new Set(selected);
    const ordered = rows.filter(row => ids.has(row.id));
    if (ordered.length < 2 || ordered.length !== ids.size || ids.size !== selected.length) throw new Error("请选择至少两个相邻分镜");
    const first = rows.indexOf(ordered[0]);
    if (ordered.some((row, i) => rows[first + i] !== row)) throw new Error("连续段只能包含相邻分镜");
    return ordered;
}

export type ContinuityCut = { rowId: string; reason: string };

export function automaticCuts(ordered: StoryboardRow[], nodes: CanvasNodeData[]): ContinuityCut[] {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const masters = new Map(nodes.filter(node => node.metadata?.scenePack?.role === "master")
        .map(node => [node.metadata!.scenePack!.packId, node]));
    function scene(id: string) {
        const node = byId.get(id);
        const master = byId.get(node?.metadata?.sceneMasterId ?? "");
        const pack = node?.metadata?.scenePack ?? master?.metadata?.scenePack;
        return {
            key: pack?.packId ?? node?.metadata?.sceneMasterId ?? id,
            label: (pack && masters.get(pack.packId)?.title) || master?.title || node?.title || id,
            explicit: Boolean(pack || node?.metadata?.sceneMasterId),
        };
    }
    const cuts: ContinuityCut[] = [];
    const seen = new Set<string>();
    let primary: ReturnType<typeof scene> | undefined;
    let size = 0;
    for (const row of ordered) {
        const scenes = (row.assetBindings ?? []).filter(b => b.role === "environment").map(b => scene(b.nodeId));
        const next = scenes.find(s => s.explicit) ?? scenes[0];
        const changed = primary && next && primary.key !== next.key && !scenes.some(s => seen.has(s.key));
        if (size === maxContinuityShots || changed) {
            const reason = size === maxContinuityShots ? `满 ${maxContinuityShots} 镜` : `换场：${primary!.label} → ${next!.label}`;
            cuts.push({rowId: row.id, reason});
            seen.clear();
            size = 0;
            primary = undefined;
        }
        primary ??= next;
        scenes.forEach(s => seen.add(s.key));
        size++;
    }
    return cuts;
}

export function moveFirstShotBack(cuts: ContinuityCut[], group: StoryboardRow[]) {
    const remaining = cuts.filter(c => c.rowId !== group[0].id);
    if (group[1]) remaining.push({rowId:group[1].id, reason:"手动切分"});
    return remaining;
}

/** 校验确认时的边界，提交阶段沿用同一份分批。 */
export function groupsAtCuts(rows: StoryboardRow[], ids: string[], cuts: string[]) {
    const ordered = adjacentShots(rows, ids);
    const starts = new Set(cuts);
    if (ordered.some((row, i) => row.id !== ids[i]) || starts.has(ids[0]) ||
        starts.size !== cuts.length || cuts.some(id => !ids.includes(id))) throw new Error("分镜顺序或切分点已变化，请重新确认计划");
    const groups: StoryboardRow[][] = [];
    for (const row of ordered) {
        if (!groups.length || starts.has(row.id)) groups.push([]);
        const group = groups[groups.length - 1];
        if (group.length === maxContinuityShots) throw new Error("每批最多 4 镜，请调整切分点");
        group.push(row);
    }
    return groups;
}
