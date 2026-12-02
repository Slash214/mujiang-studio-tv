import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";
import { CanvasGroupHeadings } from "@/mujiang/canvas-layout/group-headings";
import { arrangeCanvasGroups, autoArrangeScope } from "@/mujiang/canvas-layout/groups";

test("zero or one movable selection arranges the canvas; two movable selections limit the scope", () => {
    const nodes: CanvasNodeData[]=["a","b","c","locked","child","frame","hidden"].map(id=>({
        id, type:id==="frame"?CanvasNodeType.Frame:CanvasNodeType.Image,title:id,width:160,height:90,position:{x:0,y:0},
        parentId:id==="child"?"frame":undefined,metadata:{locked:id==="locked",batchRootId:id==="hidden"?"a":undefined},
    }));
    for(const ids of [[],["a"],["b","locked","hidden"],["stale","frame","child"]]) {
        expect(autoArrangeScope(nodes,new Set(ids))).toEqual({candidates:nodes.slice(0,3),selectionOnly:false});
    }
    expect(autoArrangeScope(nodes,new Set(["b","c","locked"]))).toEqual({candidates:nodes.slice(1,3),selectionOnly:true});
});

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
    expect(labels).toContain(">场景_庭院</span>");
});
