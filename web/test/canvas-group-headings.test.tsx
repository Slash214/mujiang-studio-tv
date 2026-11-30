import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { CanvasGroupHeadings } from "@/mujiang/canvas-layout/group-headings";
import { arrangeCanvasGroups } from "@/mujiang/canvas-layout/groups";

test("rearranging keeps a single title per group and preserves the fixed node", () => {
    const nodes: CanvasNodeData[] = ["角色_甲", "角色_乙", "场景_庭院", "固定"].map((title, i) => ({
        id: String(i), type: CanvasNodeType.Image, title, width: 160, height: 140, position: { x: 30, y: 70 + i },
    }));
    const arranged = arrangeCanvasGroups(nodes, nodes.slice(0, 3), [], 750);
    expect(arranged[3]).toBe(nodes[3]);
    expect(arranged.filter(n => n.metadata?.layoutGroupTitle).map(n => n.metadata?.layoutGroupTitle)).toEqual(["角色", "场景"]);
    expect(arranged[0]!.position.y).toBeGreaterThan(nodes[3]!.position.y + nodes[3]!.height);
    const repeated = arrangeCanvasGroups(arranged, arranged.slice(0, 3), [], 750);
    expect(repeated.every((n, i) => n === arranged[i])).toBe(true);
    const labels = renderToStaticMarkup(<CanvasGroupHeadings nodes={repeated} scale={0.25} color="white" />);
    expect(labels).toContain(">角色</span>");
    expect(labels).toContain(">场景</span>");
});
