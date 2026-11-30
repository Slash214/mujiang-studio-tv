import { expect, test } from "bun:test";
import { arrangeCanvasLayout } from "@/mujiang/canvas-layout/arrange";
import { CanvasNodeType as T, type CanvasNodeData } from "@/types/canvas";

function node(id: string, type: T = T.Image, width = 120, height = 96): CanvasNodeData {
    return { id, type, title: id, width, height, position: { x: -50, y: 20 } };
}
const edge = (from: string, to: string) => ({ id: from + ">" + to, fromNodeId: from, toNodeId: to });
const at = (nodes: CanvasNodeData[], id: string) => nodes.find(n => n.id === id)!;

test("sections follow production order and headers have independent, stable anchors", () => {
    const input = [node("小禾四视图"), node("角色_小禾"), node("旁白", T.Audio), node("道具_书"),
        node("场景客厅"), node("镜头一", T.Video), node("分镜图01"), node("分镜表", T.Script)];
    const layout = arrangeCanvasLayout(input, [], 1400);
    expect(layout.groups.map(g => g.key)).toEqual(["script","shot","video","character","sheet","scene","prop","other"]);
    for (const group of layout.groups) {
        const anchor = at(layout.nodes, group.anchorId);
        expect(group.x).toBe(anchor.position.x);
        expect(group.y).toBe(anchor.position.y - 80);
    }
    expect(layout.nodes.map(n => n.id)).toEqual(input.map(n => n.id));
    expect(arrangeCanvasLayout(layout.nodes, [], 1400)).toEqual(layout);
});

test("wide layouts cap at eight columns and narrow widths wrap by each measured size", () => {
    const items = Array.from({ length: 10 }, (_, i) => node("道具_" + i, T.Image, i === 0 ? 190 : 85, i === 0 ? 170 : 60));
    const wide = arrangeCanvasLayout(items, [], 3000).nodes;
    expect(wide[7]!.position.y).toBe(wide[0]!.position.y);
    expect(wide[8]!.position).toEqual({ x: -50, y: 230 });
    const narrow = arrangeCanvasLayout(items, [], 315).nodes;
    expect(narrow[1]!.position.x).toBe(180);
    expect(narrow[2]!.position).toEqual({ x: -50, y: 230 });
});

test("source images and their direct generated outputs stay together without folding the script into the group", () => {
    const data = [node("剧本",T.Script),node("角色_一"),node("角色_二"),node("一_四视图"),node("二_四视图"),
        node("首帧01"),node("镜头01",T.Video),node("独立输出",T.Image)];
    data[7]!.metadata = { resultOrigin: "generated" };
    const edges = [edge("剧本","首帧01"),edge("剧本","镜头01"),edge("角色_一","一_四视图"),
        edge("角色_二","二_四视图"),edge("首帧01","镜头01"),edge("角色_一","独立输出"),edge("剧本","角色_一")];
    const { nodes, groups } = arrangeCanvasLayout(data, edges, 2000);
    for (const [from,to] of [["角色_一","一_四视图"],["角色_二","二_四视图"],["首帧01","镜头01"]]) {
        expect(at(nodes, to!).position.x).toBe(at(nodes, from!).position.x);
        expect(at(nodes, to!).position.y).toBe(at(nodes, from!).position.y + 96 + 40);
    }
    expect(at(nodes,"独立输出").position.y).toBe(at(nodes,"一_四视图").position.y + 136);
    expect(groups.map(g => g.key)).toEqual(["script","shot","character"]);
});

test("locked nodes, folder frames and their children remain in place without overlapping the new layout", () => {
    const frame = node("folder", T.Frame, 480, 320);
    const member = { ...node("角色_原图"), parentId: frame.id };
    const locked = { ...node("locked"), metadata: { locked: true }, position: { x: 0, y: 420 } };
    const data = [node("剧本",T.Script), locked, frame, member];
    const layout = arrangeCanvasLayout(data, [], 1000);
    expect(layout.nodes.slice(1)).toEqual(data.slice(1));
    expect(layout.groups[0]!.y).toBeGreaterThanOrEqual(locked.position.y + locked.height + 40);
    expect(arrangeCanvasLayout(layout.nodes, [], 1000)).toEqual(layout);
    expect(data[0]!.position).toEqual({ x: -50, y: 20 });
});

test("cycles, ambiguous references and deleted endpoints leave every node exactly once", () => {
    const a = node("a"), b = node("b");
    a.metadata = b.metadata = { resultOrigin: "generated" };
    const edges = [edge("a","b"),edge("b","a"),edge("a","a"),edge("missing","a")];
    const layout = arrangeCanvasLayout([a,b], edges, 50);
    expect(layout.nodes).toHaveLength(2);
    expect(layout.nodes[0]!.position).not.toEqual(layout.nodes[1]!.position);
    expect(arrangeCanvasLayout(layout.nodes, edges, 50)).toEqual(layout);
});

test("an unselected group's header is reserved even when its body does not intersect the selection", () => {
    const obstacle = node("场景_街道");
    obstacle.position.y = 180;
    obstacle.metadata = { layoutGroupTitle: "场景" };
    const result = arrangeCanvasLayout([node("场景_院子")], [], 800, [obstacle]);
    expect(result.groups[0]!.y).toBeGreaterThanOrEqual(obstacle.position.y + obstacle.height + 40);
    expect(result.nodes).toHaveLength(1);
});

test("named generated images and videos prefer their recorded source among multiple references", () => {
    const source = node("角色_燕");
    const shot = node("首帧01");
    const image = node("道具_放大");
    const video = node("镜01", T.Video);
    image.metadata = { resultOrigin: "derived" };
    video.metadata = { generatedFromNodeId: source.id };
    const edges = [edge(shot.id,video.id),edge(source.id,image.id)];
    const layout = arrangeCanvasLayout([source,shot,image,video],edges,1600);
    expect(layout.groups.map(g => g.key)).toEqual(["shot","character"]);
    expect(at(layout.nodes, image.id).position.y).toBe(at(layout.nodes,source.id).position.y + 136);
    expect(at(layout.nodes, video.id).position.y).toBe(at(layout.nodes,image.id).position.y + 136);
});

test("nested edits stay with their original source even when children arrive first", () => {
    const source = node("角色_原图"), edit = node("绘制B"), result = node("结果C"), reference = node("道具_参考");
    edit.metadata = { generationType: "edit" };
    result.metadata = { generatedFromNodeId: edit.id };
    reference.metadata = { taskId: "unrelated-task" };
    const edges = [edge(source.id, edit.id), edge(reference.id, result.id), edge(result.id, reference.id)];
    const forward = [source, edit, result, reference];
    for (const input of [forward, [...forward].reverse()]) {
        const layout = arrangeCanvasLayout(input, edges, 1200);
        expect(layout.groups.map(group => group.key)).toEqual(["character","prop"]);
        expect(at(layout.nodes,edit.id).position.y).toBe(at(layout.nodes,source.id).position.y + 136);
        expect(at(layout.nodes,result.id).position.y).toBe(at(layout.nodes,edit.id).position.y + 136);
        expect(at(layout.nodes,reference.id).position.y).toBeGreaterThan(at(layout.nodes,result.id).position.y + 136);
    }
});

test("breaks only the cycle while retaining every descendant in both input orders", () => {
    const a = node("a"), b = node("b"), c = node("c"), d = node("d");
    a.metadata = { generatedFromNodeId: c.id };
    b.metadata = { generatedFromNodeId: a.id };
    c.metadata = { generatedFromNodeId: b.id };
    d.metadata = { generatedFromNodeId: c.id };
    for (const input of [[d,c,b,a], [a,b,c,d]]) {
        const layout = arrangeCanvasLayout(input, [], 1200);
        expect(layout.groups.map(g => g.anchorId)).toEqual([a.id]);
        expect([a,b,c,d].map(n => at(layout.nodes,n.id).position.y)).toEqual([20,156,292,428]);
    }
});
