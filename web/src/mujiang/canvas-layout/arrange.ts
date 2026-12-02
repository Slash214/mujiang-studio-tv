import { isFrameNode } from "@/lib/canvas/canvas-frame";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";

import { headingMetrics } from "./heading-metrics";

const sections = [
    ["script", "剧本"], ["shot", "首帧 / 分镜图"], ["video", "视频"], ["character", "角色"],
    ["sheet", "角色卡"], ["scene", "场景"], ["prop", "道具"], ["other", "其他"],
] as const;
type Section = typeof sections[number][0];
const GAP = 40;
const directionOrder: Record<string, number> = { S: 0, reverse: 0, W: 1, left: 1, E: 2, right: 2, top: 3, overhead: 3 };
function angleOrder(node: CanvasNodeData) {
    return directionOrder[node.metadata?.scenePack?.direction ?? node.metadata?.sceneDirection ?? ""] ?? 4;
}

function category(node: CanvasNodeData): Section {
    const title = node.title.trim();
    const meta = node.metadata;
    if (node.type === CanvasNodeType.Image && (meta?.sceneMasterId || meta?.scenePack)) return "scene";
    if (node.type === CanvasNodeType.Script || meta?.workflowKind === "script" || /^(剧本|分镜脚本)/.test(title)) return "script";
    if (node.type === CanvasNodeType.Image && (/首帧|分镜图/.test(title) || meta?.workflowKind === "shot" || meta?.shotIndex !== undefined)) return "shot";
    if (node.type === CanvasNodeType.Video) return "video";
    if (/四视图|角色卡/.test(title) || (meta && "characterSheetSourceId" in meta)) return "sheet";
    if (/^角色_/.test(title) || meta?.assetCategory === "character" || meta?.workflowKind === "character") return "character";
    if (/^场景/.test(title) || meta?.assetCategory === "environment" || meta?.workflowKind === "scene") return "scene";
    if (/^道具_/.test(title) || meta?.assetCategory === "prop") return "prop";
    return "other";
}

// One primary source per result keeps generation chains together without pulling in
// every secondary asset referenced by a script. Ordinary image links stay independent.
function imageOutputStacks(nodes: CanvasNodeData[], connections: readonly CanvasConnection[]) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const packMasters = new Map<string, string>();
    const sceneMasters = new Set<string>();
    for (const node of nodes) {
        if (node.type !== CanvasNodeType.Image) continue;
        if (node.metadata?.scenePack?.role === "master") packMasters.set(node.metadata.scenePack.packId, node.id);
        const masterId = node.metadata?.sceneMasterId;
        if (masterId && byId.get(masterId)?.type === CanvasNodeType.Image) sceneMasters.add(masterId);
    }
    const angles = new Set<string>();
    const inputs = new Map<string, CanvasNodeData[]>();
    for (const edge of connections) {
        const source = byId.get(edge.fromNodeId);
        if (source?.type !== CanvasNodeType.Image || source.id === edge.toNodeId || edge.relation === "storyboard-asset-reference") continue;
        const refs = inputs.get(edge.toNodeId);
        if (refs) refs.push(source);
        else inputs.set(edge.toNodeId, [source]);
    }
    const parents = new Map<string, string>();
    for (const node of nodes) {
        if (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video) continue;
        const refs = inputs.get(node.id) ?? [];
        const meta = node.metadata;
        if (node.type === CanvasNodeType.Image && (category(node) === "scene" || sceneMasters.has(node.id))) {
            const pack = meta?.scenePack;
            const direct = byId.get(meta?.sceneMasterId ?? "");
            const parent = direct?.type === CanvasNodeType.Image && direct.id !== node.id ? direct.id
                : pack?.role === "angle" ? packMasters.get(pack.packId) : undefined;
            if (pack?.role !== "master" && parent) {
                parents.set(node.id, parent);
                angles.add(node.id);
            }
            continue;
        }
        const sheetSource = meta && "characterSheetSourceId" in meta ? meta.characterSheetSourceId : undefined;
        const explicitId = typeof sheetSource === "string" ? sheetSource : meta?.generatedFromNodeId;
        const origin = byId.get(explicitId ?? "");
        let source = origin?.id !== node.id && (origin?.type === CanvasNodeType.Image || origin?.type === CanvasNodeType.Video) ? origin : undefined;
        if (!source && category(node) === "sheet") {
            source = refs.find(ref => category(ref) === "character") || refs[0];
        } else if (!source && node.type === CanvasNodeType.Video) {
            source = refs.find(ref => category(ref) === "shot");
        }
        if (!source && (meta?.resultOrigin === "generated" || meta?.resultOrigin === "derived" || meta?.generationType === "edit")) {
            source = refs[0];
        }
        if (source) parents.set(node.id, source.id);
    }

    // Break corrupted cycles at a stable ID before traversing the resulting forest.
    const settled = new Set<string>();
    for (const { id } of nodes) {
        const path = new Set<string>();
        let cursor: string | undefined = id;
        while (cursor !== undefined && !settled.has(cursor)) {
            if (path.has(cursor)) {
                const cycleStart = cursor;
                let root = cursor;
                do {
                    cursor = parents.get(cursor)!;
                    if (cursor < root) root = cursor;
                } while (cursor !== cycleStart);
                parents.delete(root);
                break;
            }
            path.add(cursor);
            cursor = parents.get(cursor);
        }
        for (const visited of path) settled.add(visited);
    }
    const children = new Map<string, CanvasNodeData[]>();
    for (const [childId, parentId] of parents) {
        const child = byId.get(childId)!;
        const siblings = children.get(parentId);
        if (siblings) siblings.push(child);
        else children.set(parentId, [child]);
    }
    for (const siblings of children.values()) {
        siblings.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    }
    return nodes.filter(node => !parents.has(node.id)).map(root => {
        const stack: CanvasNodeData[] = [];
        const pending = [root];
        while (pending.length) {
            const node = pending.pop()!;
            stack.push(node);
            const outputs = children.get(node.id) ?? [];
            for (let i = outputs.length - 1; i >= 0; i--) pending.push(outputs[i]!);
        }
        // Keep direct angle siblings contiguous even when an angle has its own edits.
        const views = (children.get(root.id) ?? []).filter(n => angles.has(n.id)).sort((a,b) => angleOrder(a) - angleOrder(b));
        const viewIds = new Set(views.map(n => n.id));
        return { key: sceneMasters.has(root.id) ? "scene" as const : category(root),
            stack: views.length ? [root, ...views, ...stack.slice(1).filter(n => !viewIds.has(n.id))] : stack };
    });
}

export function arrangeCanvasLayout(nodes: readonly CanvasNodeData[], connections: readonly CanvasConnection[], viewportWidth: number, obstacles: readonly CanvasNodeData[] = [], scale = 1) {
    const { titleHeight, minTitleWidth, headingBand } = headingMetrics(scale);
    const fixed = [...obstacles, ...nodes.filter(node => node.metadata?.locked || node.parentId || isFrameNode(node))];
    const obstacleTop = (node: CanvasNodeData) => node.position.y - titleHeight
        - headingBand * (Number(Boolean(node.metadata?.layoutGroupTitle)) + Number(Boolean(node.metadata?.layoutSceneGroup)));
    fixed.sort((a, b) => obstacleTop(a) - obstacleTop(b));
    const fixedIds = new Set(fixed.map(node => node.id));
    const candidates = nodes.filter(node => !fixedIds.has(node.id));
    const groups: { anchorId: string; key: Section; label: string; x: number; y: number }[] = [];
    const sceneRoots = new Set<string>();
    if (!candidates.length) return { nodes: [...nodes], groups, sceneRoots };

    const stacks = imageOutputStacks(candidates, connections);
    const left = Math.min(...candidates.map(node => node.position.x));
    let y = Math.min(...candidates.map(node => node.position.y));
    const available = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1600;
    const positions = new Map<string, Position>();
    for (const [key, label] of sections) {
        const members = stacks.filter(member => member.key === key);
        if (!members.length) continue;
        const familyHeading = key === "scene";
        let row: { stack: CanvasNodeData[]; x: number }[] = [];
        let width = 0;
        let height = 0;
        let firstRow = true;
        const flushRow = () => {
            if (!row.length) return;
            const header = titleHeight + headingBand * (Number(firstRow) + Number(familyHeading));
            if (positions.size) y += header;
            for (const obstacle of fixed) {
                const { x: ox, y: oy } = obstacle.position;
                if (left + width + GAP <= ox || ox + Math.max(obstacle.width, minTitleWidth) + GAP <= left) continue;
                if (y + height + GAP > obstacleTop(obstacle) && y - header < oy + obstacle.height + GAP) {
                    y = oy + obstacle.height + GAP + header;
                }
            }
            if (firstRow) {
                groups.push({ anchorId: row[0]!.stack[0]!.id, key, label, x: left, y: y - header });
                firstRow = false;
            }
            for (const { stack, x } of row) {
                if (familyHeading) sceneRoots.add(stack[0]!.id);
                let stackY = y;
                for (const node of stack) {
                    positions.set(node.id, { x, y: stackY });
                    stackY += node.height + GAP + titleHeight;
                }
            }
            y += height + GAP;
            row = [];
            width = 0;
            height = 0;
        };
        for (const { stack } of members) {
            const stackWidth = Math.max(minTitleWidth, ...stack.map(node => node.width));
            if (row.length >= 8 || (row.length && width + GAP + stackWidth > available)) flushRow();
            const offset = width + (row.length ? GAP : 0);
            row.push({ stack, x: left + offset });
            width = offset + stackWidth;
            const stackHeight = stack.reduce((sum, node) => sum + node.height, 0) + (stack.length - 1) * (GAP + titleHeight);
            height = Math.max(height, stackHeight);
        }
        flushRow();
    }
    return { nodes: nodes.map(node => {
        const position = positions.get(node.id);
        return position && (position.x !== node.position.x || position.y !== node.position.y) ? { ...node, position } : node;
    }), groups, sceneRoots };
}
