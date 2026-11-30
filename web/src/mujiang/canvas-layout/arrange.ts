import { isFrameNode } from "@/lib/canvas/canvas-frame";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "@/types/canvas";

const sections = [
    ["script", "剧本"], ["shot", "首帧 / 分镜图"], ["video", "视频"], ["character", "角色"],
    ["sheet", "角色卡"], ["scene", "场景"], ["prop", "道具"], ["other", "其他"],
] as const;
type Section = typeof sections[number][0];
const GAP = 40;
export const GROUP_TITLE_OFFSET = 80;

function category(node: CanvasNodeData): Section {
    const title = node.title.trim();
    const meta = node.metadata;
    if (node.type === CanvasNodeType.Script || meta?.workflowKind === "script" || /^(剧本|分镜脚本)/.test(title)) return "script";
    if (node.type === CanvasNodeType.Image && (/首帧|分镜图/.test(title) || meta?.workflowKind === "shot" || meta?.shotIndex !== undefined)) return "shot";
    if (node.type === CanvasNodeType.Video) return "video";
    if (/四视图|角色卡/.test(title) || (meta && "characterSheetSourceId" in meta)) return "sheet";
    if (/^角色_/.test(title) || meta?.assetCategory === "character" || meta?.workflowKind === "character") return "character";
    if (/^场景/.test(title) || meta?.assetCategory === "environment" || meta?.workflowKind === "scene") return "scene";
    if (/^道具_/.test(title) || meta?.assetCategory === "prop") return "prop";
    return "other";
}

// Only pair direct image outputs. A script's storyboard references can connect every
// asset in a production, so following connected components would erase the sections.
function imageOutputStacks(nodes: CanvasNodeData[], connections: readonly CanvasConnection[]) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const inputs = new Map<string, CanvasNodeData[]>();
    for (const edge of connections) {
        const source = byId.get(edge.fromNodeId);
        if (source?.type !== CanvasNodeType.Image || source.id === edge.toNodeId || edge.relation === "storyboard-asset-reference") continue;
        const refs = inputs.get(edge.toNodeId);
        if (refs) refs.push(source);
        else inputs.set(edge.toNodeId, [source]);
    }
    const children = new Map<string, CanvasNodeData[]>();
    const attached = new Set<string>();
    for (const node of nodes) {
        if (children.has(node.id)) continue;
        if (node.type !== CanvasNodeType.Image && node.type !== CanvasNodeType.Video) continue;
        const section = category(node);
        const refs = inputs.get(node.id) ?? [];
        const meta = node.metadata;
        const sourceId = meta && "characterSheetSourceId" in meta ? meta.characterSheetSourceId : undefined;
        const candidates = refs.filter(ref => !attached.has(ref.id));
        const origin = byId.get(meta?.generatedFromNodeId ?? "");
        let source = origin?.type === CanvasNodeType.Image && origin.id !== node.id && !attached.has(origin.id) ? origin : undefined;
        if (!source && section === "sheet") {
            source = candidates.find(ref => ref.id === sourceId) || candidates.find(ref => category(ref) === "character") || candidates[0];
        } else if (!source && section === "video") {
            source = candidates.find(ref => category(ref) === "shot") || candidates.find(ref => category(ref) === "other");
        } else if (!source && (meta?.resultOrigin === "generated" || meta?.resultOrigin === "derived" || meta?.generationType === "edit" || meta?.taskId)) {
            source = candidates[0];
        }
        if (!source) continue;
        const outputs = children.get(source.id);
        if (outputs) outputs.push(node);
        else children.set(source.id, [node]);
        attached.add(node.id);
    }
    return nodes.filter(node => !attached.has(node.id)).map(root => [root, ...(children.get(root.id) ?? [])]);
}

export function arrangeCanvasLayout(nodes: readonly CanvasNodeData[], connections: readonly CanvasConnection[], viewportWidth: number, obstacles: readonly CanvasNodeData[] = []) {
    const fixed = [...obstacles, ...nodes.filter(node => node.metadata?.locked || node.parentId || isFrameNode(node))];
    const obstacleTop = (node: CanvasNodeData) => node.position.y - (node.metadata?.layoutGroupTitle ? GROUP_TITLE_OFFSET : 0);
    fixed.sort((a, b) => obstacleTop(a) - obstacleTop(b));
    const fixedIds = new Set(fixed.map(node => node.id));
    const candidates = nodes.filter(node => !fixedIds.has(node.id));
    const groups: { anchorId: string; key: Section; label: string; x: number; y: number }[] = [];
    if (!candidates.length) return { nodes: [...nodes], groups };

    const stacks = imageOutputStacks(candidates, connections);
    const left = Math.min(...candidates.map(node => node.position.x));
    let y = Math.min(...candidates.map(node => node.position.y));
    const available = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1600;
    const positions = new Map<string, Position>();
    for (const [key, label] of sections) {
        const members = stacks.filter(([root]) => category(root!) === key);
        if (!members.length) continue;
        let row: { stack: CanvasNodeData[]; x: number }[] = [];
        let width = 0;
        let height = 0;
        let firstRow = true;
        const flushRow = () => {
            if (!row.length) return;
            const header = firstRow ? GROUP_TITLE_OFFSET : 0;
            for (const obstacle of fixed) {
                const { x: ox, y: oy } = obstacle.position;
                if (left + width + GAP <= ox || ox + obstacle.width + GAP <= left) continue;
                if (y + height + GAP > obstacleTop(obstacle) && y - header < oy + obstacle.height + GAP) {
                    y = oy + obstacle.height + GAP + header;
                }
            }
            if (firstRow) {
                groups.push({ anchorId: row[0]!.stack[0]!.id, key, label, x: left, y: y - GROUP_TITLE_OFFSET });
                firstRow = false;
            }
            for (const { stack, x } of row) {
                let stackY = y;
                for (const node of stack) {
                    positions.set(node.id, { x, y: stackY });
                    stackY += node.height + GAP;
                }
            }
            y += height + GAP;
            row = [];
            width = 0;
            height = 0;
        };
        for (const stack of members) {
            const stackWidth = Math.max(...stack.map(node => node.width));
            if (row.length >= 8 || (row.length && width + GAP + stackWidth > available)) flushRow();
            const offset = width + (row.length ? GAP : 0);
            row.push({ stack, x: left + offset });
            width = offset + stackWidth;
            const stackHeight = stack.reduce((sum, node) => sum + node.height + GAP, -GAP);
            height = Math.max(height, stackHeight);
        }
        flushRow();
        y += GROUP_TITLE_OFFSET;
    }
    return { nodes: nodes.map(node => {
        const position = positions.get(node.id);
        return position && (position.x !== node.position.x || position.y !== node.position.y) ? { ...node, position } : node;
    }), groups };
}
