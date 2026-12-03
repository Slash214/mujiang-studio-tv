import { describe, expect, test } from "bun:test";

import { CANVAS_NODES_JSON_CLIPBOARD_PREFIX, createCanvasNodesClipboardMarker, loadCanvasNodesClipboard, restoreCanvasClipboardForOwner, saveCanvasNodesClipboard, type CanvasNodesClipboard } from "../src/lib/canvas/canvas-clipboard";
import { pasteCanvasAtPosition } from "../src/pages/canvas/canvas-project-clipboard";
import { CanvasNodeType } from "../src/types/canvas";

/** 两个标签页共用的工作区本地库（IndexedDB 的替身）。 */
function sharedStorage() {
    const data = new Map<string, string>();
    return { getItem: async (name: string) => data.get(name) ?? null, setItem: async (name: string, value: string) => { data.set(name, value); } };
}

const clipboard: CanvasNodesClipboard = {
    nodes: [
        { id: "shot", type: CanvasNodeType.Image, title: "镜头 1 · 分镜图", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { storageKey: "resource:shot" } },
        { id: "note", type: CanvasNodeType.Text, title: "备注", position: { x: 400, y: 0 }, width: 200, height: 120, metadata: { content: "推门" } },
    ],
    connections: [{ id: "edge", fromNodeId: "note", toNodeId: "shot" }],
};

describe("跨画布复制粘贴节点（走查 #19）", () => {
    test("画布 1 复制，画布 2（另一个窗口）按剪贴板标记取回同样的节点和连线", async () => {
        const storage = sharedStorage();
        const marker = createCanvasNodesClipboardMarker(clipboard.nodes.length);
        await saveCanvasNodesClipboard(marker, clipboard, storage);
        expect(await loadCanvasNodesClipboard(marker, storage)).toEqual({ ...clipboard, directorScenes: undefined });
    });

    test("旧标记不会贴出后来复制的内容；普通文字不当作节点", async () => {
        const storage = sharedStorage();
        const first = createCanvasNodesClipboardMarker(1);
        await saveCanvasNodesClipboard(first, { nodes: [clipboard.nodes[0]], connections: [] }, storage);
        const second = createCanvasNodesClipboardMarker(2);
        await saveCanvasNodesClipboard(second, clipboard, storage);
        expect(second).not.toBe(first);
        expect(await loadCanvasNodesClipboard(first, storage)).toBeNull();
        expect(await loadCanvasNodesClipboard("推门进来", storage)).toBeNull();
        expect((await loadCanvasNodesClipboard(`${CANVAS_NODES_JSON_CLIPBOARD_PREFIX}${JSON.stringify(clipboard)}`, storage))?.nodes).toHaveLength(2);
    });

    test("右键粘贴：系统剪贴板只有节点标记、本页没有复制过时，按标记取回后贴到点击位置", async () => {
        let memory: CanvasNodesClipboard | null = null;
        const pasted: Array<{ x: number; y: number; count: number }> = [];
        const warnings: string[] = [];
        await pasteCanvasAtPosition({ x: 120, y: 80 }, {
            shouldPreferCopiedNodes: () => false,
            pasteCopiedNodes: (position) => {
                if (!memory) return false;
                pasted.push({ ...position, count: memory.nodes.length });
                return true;
            },
            // 系统剪贴板里是节点标记：按原逻辑不处理。
            pasteSystemClipboard: async (_point, onMarker) => { await onMarker("current"); return true; },
            restoreCopiedNodes: async () => { memory = clipboard; return true; },
            warn: (content) => warnings.push(content),
        });

        expect(pasted).toEqual([{ x: 120, y: 80, count: 2 }]);
        expect(warnings).toEqual([]);
    });
    test("右键遇到失效标记不会粘本页缓存", async () => {
        let pasted = false;
        await pasteCanvasAtPosition({ x: 0, y: 0 }, {
            shouldPreferCopiedNodes: () => true,
            pasteCopiedNodes: () => { pasted = true; return true; },
            pasteSystemClipboard: async (_position, onMarker) => { await onMarker("stale"); return true; },
            restoreCopiedNodes: async () => false,
            warn: () => {},
        });
        expect(pasted).toBe(false);
    });

    test("切换画布后完成的读取不会覆盖新画布剪贴板", async () => {
        let alive = true;
        let applied = false;
        let finish!: (value: CanvasNodesClipboard) => void;
        const pending = restoreCanvasClipboardForOwner("current", () => alive, () => { applied = true; },
            () => new Promise((resolve) => { finish = resolve; }));
        alive = false;
        finish(clipboard);
        expect(await pending).toBe(false);
        expect(applied).toBe(false);
    });
    test("系统未授权读取时允许本页内存粘贴", async () => {
        let pasted = 0;
        await pasteCanvasAtPosition({ x: 0, y: 0 }, {
            shouldPreferCopiedNodes: () => false,
            pasteCopiedNodes: () => { pasted++; return true; },
            pasteSystemClipboard: async () => { throw new Error("permission denied"); },
            restoreCopiedNodes: async () => false,
            warn: () => {},
        });
        expect(pasted).toBe(1);
    });
});
