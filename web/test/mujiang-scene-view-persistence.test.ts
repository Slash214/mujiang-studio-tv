import { describe, expect, it } from "bun:test";
import { persistSceneViewNode } from "../src/mujiang/storyboard/persist-scene-view";
import { sceneViewPrompt } from "../src/mujiang/storyboard/scene-views";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "../src/types/canvas";

const master: CanvasNodeData = { id: "master", type: CanvasNodeType.Image, title: "场景·店", width: 320, height: 180, position: { x: 0, y: 0 } };
const scene = (dir: string) => ({ ...master, id: dir, title: dir, metadata: { sceneMasterId: master.id, sceneDirection: dir } } as CanvasNodeData);
const edge = (id: string) => ({ id: "edge-" + id, fromNodeId: master.id, toNodeId: id });

describe("scene direction generation", () => {
    it("registers each target and preserves edits made while the image was queued", async () => {
        let revision = 44;
        const nodes = new Map([[master.id, master]]);
        nodes.set("interior", { ...master, id: "interior" });
        const edges = new Map<string, CanvasConnection>();
        const read = async () => ({ revision, nodes: Array.from(nodes.values()), connections: Array.from(edges.values()) });
        const patch: NonNullable<Parameters<typeof persistSceneViewNode>[5]> = async p => {
            expect(p.baseRevision).toBe(revision);
            expect(p.requireBaseRevision).toBe(true);
            for (const n of p.upsertNodes as CanvasNodeData[]) nodes.set(n.id, n);
            for (const e of (p.upsertConnections || []) as CanvasConnection[]) edges.set(e.id, e);
            return { op: "canvas.document.patch", replayed: false, result: { revision: ++revision, canvasId: "project" } };
        };
        for (const d of ["reverse", "left", "right", "overhead"]) {
            const n = scene(d);
            const sources = [edge(d)];
            if (d === "reverse") sources.push({id:"edge-interior",fromNodeId:"interior",toNodeId:d});
            await persistSceneViewNode("project", n, sources, undefined, read, patch);
            if (d === "reverse") expect(edges.get("edge-interior")?.toNodeId).toBe(d);
            expect(nodes.get(d)?.metadata?.sceneDirection).toBe(d);
            nodes.set(d, { ...n, title: "用户改名" });
            revision++;
            await persistSceneViewNode("project", n, sources, { status: "success", storageKey: "resource:" + d }, read, patch);
            expect(nodes.get(d)?.title).toBe("用户改名");
        }
        expect(edges.size).toBe(5);
        expect(Array.from(nodes.values()).filter(n => n.metadata?.storageKey).length).toBe(4);
        nodes.delete("left");
        await expect(persistSceneViewNode("project", scene("left"), [edge("left")], { storageKey: "resource:left" }, read, patch)).rejects.toThrow("已删除");
    });
    it("describes different camera positions in the same fixed world", () => {
        expect(sceneViewPrompt(master, "reverse")).toContain("180-degree");
        expect(sceneViewPrompt(master, "left")).toContain("far LEFT wall");
        expect(sceneViewPrompt(master, "right")).toContain("far RIGHT wall");
        expect(sceneViewPrompt(master, "overhead")).toContain("top-down");
    });
});
