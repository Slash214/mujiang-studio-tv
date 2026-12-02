import { isHiddenBatchChild } from "@/lib/canvas/canvas-project-domain";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { arrangeCanvasLayout } from "./arrange";

import { isFrameNode } from "@/lib/canvas/canvas-frame";

export function autoArrangeScope(all: CanvasNodeData[], selectedIds: ReadonlySet<string>) {
    const movable = all.filter(node => !node.parentId && !node.metadata?.locked && !isFrameNode(node) && !isHiddenBatchChild(node, all));
    const selected = movable.filter(node => selectedIds.has(node.id));
    return selected.length >= 2 ? { candidates: selected, selectionOnly: true } : { candidates: movable, selectionOnly: false };
}

// Frames, locked nodes and unselected nodes keep their positions. Reserve a
// clear band for the arrangement if it would cover any of those objects.
export function arrangeCanvasGroups(all: CanvasNodeData[], candidates: CanvasNodeData[], edges: CanvasConnection[], width: number, scale = 1) {
    if (!candidates.length) return all;
    const selectedIds = new Set(candidates.map(node => node.id));
    const obstacles = all.filter(node => !selectedIds.has(node.id) && !isHiddenBatchChild(node, all));
    const { nodes, groups, sceneRoots } = arrangeCanvasLayout(candidates, edges, width, obstacles, scale);
    const titles = new Map(groups.map(group => [group.anchorId, group.label]));
    const arranged = new Map(nodes.map(node => [node.id, node]));
    return all.map(original => {
        const node = arranged.get(original.id);
        if (!node) return original;
        const position = node.position;
        const title = titles.get(node.id);
        const sceneRoot = sceneRoots.has(node.id) || undefined;
        if (sceneRoot === original.metadata?.layoutSceneGroup && position.x === original.position.x && position.y === original.position.y && title === original.metadata?.layoutGroupTitle) return original;
        const metadata = { ...original.metadata };
        if (sceneRoot) metadata.layoutSceneGroup = true;
        else delete metadata.layoutSceneGroup;
        if (title) metadata.layoutGroupTitle = title;
        else delete metadata.layoutGroupTitle;
        return { ...original, position, metadata };
    });
}
