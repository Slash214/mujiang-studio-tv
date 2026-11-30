import { isHiddenBatchChild } from "@/lib/canvas/canvas-project-domain";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import { arrangeCanvasLayout } from "./arrange";

export { GROUP_TITLE_OFFSET } from "./arrange";

// Frames, locked nodes and unselected nodes keep their positions. Reserve a
// clear band for the arrangement if it would cover any of those objects.
export function arrangeCanvasGroups(all: CanvasNodeData[], candidates: CanvasNodeData[], edges: CanvasConnection[], width: number) {
    if (!candidates.length) return all;
    const selectedIds = new Set(candidates.map(node => node.id));
    const obstacles = all.filter(node => !selectedIds.has(node.id) && !isHiddenBatchChild(node, all));
    const { nodes, groups } = arrangeCanvasLayout(candidates, edges, width, obstacles);
    const titles = new Map(groups.map(group => [group.anchorId, group.label]));
    const arranged = new Map(nodes.map(node => [node.id, node]));
    return all.map(original => {
        const node = arranged.get(original.id);
        if (!node) return original;
        const position = node.position;
        const title = titles.get(node.id);
        if (position.x === original.position.x && position.y === original.position.y && title === original.metadata?.layoutGroupTitle) return original;
        const metadata = { ...original.metadata };
        if (title) metadata.layoutGroupTitle = title;
        else delete metadata.layoutGroupTitle;
        return { ...original, position, metadata };
    });
}
