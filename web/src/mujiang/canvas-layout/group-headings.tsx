import { memo } from "react";
import type { CanvasNodeData } from "@/types/canvas";
import { GROUP_TITLE_OFFSET } from "./groups";

export const CanvasGroupHeadings = memo(function CanvasGroupHeadings({ nodes, scale, color }: { nodes: CanvasNodeData[]; scale: number; color: string }) {
    const fontSize = Math.max(32, 12 / scale);
    return <>{nodes.map(node => node.metadata?.layoutGroupTitle && (
        <span key={node.id} className="pointer-events-none absolute select-none whitespace-nowrap font-semibold"
            style={{ color, left: node.position.x, top: node.position.y - Math.max(GROUP_TITLE_OFFSET, fontSize + 8), fontSize, lineHeight: 1 }}>
            {node.metadata.layoutGroupTitle}
        </span>
    ))}</>;
});
