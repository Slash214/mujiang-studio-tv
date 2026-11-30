import { memo } from "react";
import type { CanvasNodeData } from "@/types/canvas";
import { GROUP_TITLE_OFFSET } from "./groups";

export const CanvasGroupHeadings = memo(function CanvasGroupHeadings({ nodes, scale, color }: { nodes: CanvasNodeData[]; scale: number; color: string }) {
    return <>{nodes.map(node => node.metadata?.layoutGroupTitle && (
        <span key={node.id} className="pointer-events-none absolute select-none whitespace-nowrap font-semibold"
            style={{ color, left: node.position.x, top: node.position.y - GROUP_TITLE_OFFSET, fontSize: Math.min(68, Math.max(32, 12 / scale)), lineHeight: 1 }}>
            {node.metadata.layoutGroupTitle}
        </span>
    ))}</>;
});
