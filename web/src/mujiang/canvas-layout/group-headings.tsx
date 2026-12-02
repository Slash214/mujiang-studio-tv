import { Fragment, memo } from "react";
import type { CanvasNodeData } from "@/types/canvas";
import { headingMetrics } from "./heading-metrics";

export const CanvasGroupHeadings = memo(function CanvasGroupHeadings({ nodes, scale, color }: { nodes: CanvasNodeData[]; scale: number; color: string }) {
    const { titleHeight, minTitleWidth, fontSize, headingBand } = headingMetrics(scale);
    return <>{nodes.map(node => {
        const section = node.metadata?.layoutGroupTitle;
        const family = node.metadata?.layoutSceneGroup;
        if (!section && !family) return null;
        const top = node.position.y - titleHeight - headingBand;
        const heading = (label: string, y: number) => <span title={label}
            className="pointer-events-none absolute select-none truncate font-semibold"
            style={{ color, left: node.position.x, top: y, maxWidth: Math.max(node.width, minTitleWidth), fontSize, lineHeight: 1 }}>
            {label}
        </span>;
        return <Fragment key={node.id}>
            {section && heading(section, family ? top - headingBand : top)}
            {family && heading(node.title, top)}
        </Fragment>;
    })}</>;
});
