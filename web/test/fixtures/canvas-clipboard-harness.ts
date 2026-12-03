import { pasteCanvasAtPosition } from "../../src/pages/canvas/canvas-project-clipboard";
import { createCanvasNodesClipboardMarker, loadCanvasNodesClipboard, saveCanvasNodesClipboard, type CanvasNodesClipboard } from "../../src/lib/canvas/canvas-clipboard";

declare global {
    interface Window {
        menuPaste: (marker: string) => Promise<string | null>;
        copyNodes: (imageBytes: number) => Promise<string>;
        pasteNodes: (marker: string) => Promise<{ count: number; contentLength: number } | null>;
    }
}

// 复制一个内嵌大图（data URL）的图片节点：体积超过 sessionStorage 约 5MB 的上限。
window.copyNodes = async (imageBytes: number) => {
    const clipboard: CanvasNodesClipboard = {
        nodes: [{ id: "big", type: "image", title: "大图", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: `data:image/png;base64,${"A".repeat(imageBytes)}` } } as CanvasNodesClipboard["nodes"][number]],
        connections: [],
    };
    const marker = createCanvasNodesClipboardMarker(1);
    await saveCanvasNodesClipboard(marker, clipboard);
    return marker;
};

window.pasteNodes = async (marker: string) => {
    const restored = await loadCanvasNodesClipboard(marker);
    return restored ? { count: restored.nodes.length, contentLength: String(restored.nodes[0].metadata?.content || "").length } : null;
};

window.menuPaste = async (marker) => {
    let cached = "previous-tab-copy";
    let pasted: string | null = null;
    await pasteCanvasAtPosition({ x: 10, y: 20 }, {
        shouldPreferCopiedNodes: () => true,
        pasteSystemClipboard: async (_position, onMarker) => { await onMarker(marker); return true; },
        restoreCopiedNodes: async (value) => {
            const result = await loadCanvasNodesClipboard(value);
            if (!result) return false;
            cached = result.nodes[0].title || "";
            return true;
        },
        pasteCopiedNodes: () => { pasted = cached; return true; },
        warn: () => {},
    });
    return pasted;
};
