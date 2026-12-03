import { isTextEditableTarget } from "../backspace-navigation-guard";
import { localForageStorageForScope } from "@/lib/localforage-storage";
import type { CanvasConnection, CanvasNodeData } from "@/types/canvas";
import type { DirectorScene } from "@/types/director";

// 只有真正的浮层才接管剪贴板。画布内的普通控件（缩放、工具栏按钮等）被点击后
// 焦点会留在按钮上，但 Ctrl/Cmd+V 仍应把内容贴到画布。
const CLIPBOARD_OVERLAY_SELECTOR = "[data-director-workbench], .ant-modal-wrap, .ant-drawer, .ant-popover, .ant-dropdown, .ant-select-dropdown, [role='dialog'], [role='menu']";

export const CANVAS_NODES_CLIPBOARD_PREFIX = "open-ai-canvas-nodes:";
export const CANVAS_NODES_JSON_CLIPBOARD_PREFIX = "open-ai-canvas-nodes-json:";

export function ownsCanvasClipboard(target: unknown, activeElement: unknown): boolean {
    return ![target, activeElement].some(value => {
        if (isTextEditableTarget(value)) return true;
        const element = value as { closest?: (selector: string) => unknown } | null;
        return Boolean(element?.closest?.(CLIPBOARD_OVERLAY_SELECTOR));
    });
}

export function isCanvasNodeClipboardMarker(value: string): boolean {
    const text = value.trim();
    return text.startsWith(CANVAS_NODES_CLIPBOARD_PREFIX) || text.startsWith(CANVAS_NODES_JSON_CLIPBOARD_PREFIX);
}

/** A paste event is a complete snapshot; never mix it with a later system read. */
export async function readCanvasClipboard(event: ClipboardEvent | null | undefined, clipboard: Pick<Clipboard, "read" | "readText"> | undefined): Promise<File | string> {
    if (event) {
        const data = event.clipboardData;
        const image = Array.from(data?.items || [])
            .filter(item => item.kind === "file" && item.type.startsWith("image/"))
            .map(item => item.getAsFile()).find(Boolean)
            || Array.from(data?.files || []).find(file => file.type.startsWith("image/"));
        return image || data?.getData("text/plain") || "";
    }
    if (clipboard?.read) {
        try {
            const items = await clipboard.read();
            const textItem = items.find(item => item.types.includes("text/plain"));
            const text = textItem ? await (await textItem.getType("text/plain")).text() : "";
            if (isCanvasNodeClipboardMarker(text)) return text;
            const image = items.find(item => item.types.some(type => type.startsWith("image/")));
            const type = image?.types.find(type => type.startsWith("image/"));
            if (image && type) return new File([await image.getType(type)], "clipboard-image.png", { type });
            return text;
        } catch {
            // Some webviews allow text access but not ClipboardItem reads.
        }
    }
    return clipboard?.readText ? clipboard.readText() : "";
}

export type CanvasNodesClipboard = { nodes: CanvasNodeData[]; connections: CanvasConnection[]; directorScenes?: DirectorScene[] };
type ClipboardStorage = { getItem: (name: string) => unknown; setItem: (name: string, value: string) => unknown };

const CANVAS_NODES_CLIPBOARD_STORE_KEY = "canvas-nodes-clipboard";

export function createCanvasNodesClipboardMarker(count: number) {
    return `${CANVAS_NODES_CLIPBOARD_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 8)}:${count}`;
}

/**
 * 复制的节点存进按工作区隔离的本地库（IndexedDB），系统剪贴板里只放标记。
 * 新窗口打开的画布、其他标签页都能按标记取回；带大图的节点也不受 sessionStorage 约 5MB 的限制。
 */
export async function saveCanvasNodesClipboard(marker: string, clipboard: CanvasNodesClipboard, storage: ClipboardStorage = localForageStorageForScope()) {
    await storage.setItem(CANVAS_NODES_CLIPBOARD_STORE_KEY, JSON.stringify({ marker, clipboard }));
}

/** 按剪贴板文字取回复制的节点：标记必须和最近一次复制一致，旧标记不会贴出别的内容。 */
export async function loadCanvasNodesClipboard(text: string, storage: ClipboardStorage = localForageStorageForScope()): Promise<CanvasNodesClipboard | null> {
    const value = text.trim();
    try {
        if (value.startsWith(CANVAS_NODES_JSON_CLIPBOARD_PREFIX)) return validCanvasNodesClipboard(JSON.parse(value.slice(CANVAS_NODES_JSON_CLIPBOARD_PREFIX.length)));
        if (!value.startsWith(CANVAS_NODES_CLIPBOARD_PREFIX)) return null;
        const raw = await storage.getItem(CANVAS_NODES_CLIPBOARD_STORE_KEY);
        if (typeof raw !== "string") return null;
        const record = JSON.parse(raw) as { marker?: unknown; clipboard?: unknown };
        return record.marker === value ? validCanvasNodesClipboard(record.clipboard) : null;
    } catch {
        return null;
    }
}

function validCanvasNodesClipboard(value: unknown): CanvasNodesClipboard | null {
    const clipboard = value as Partial<CanvasNodesClipboard> | null;
    if (!clipboard || !Array.isArray(clipboard.nodes) || !clipboard.nodes.length) return null;
    return { nodes: clipboard.nodes, connections: Array.isArray(clipboard.connections) ? clipboard.connections : [], directorScenes: Array.isArray(clipboard.directorScenes) ? clipboard.directorScenes : undefined };
}


/** 存储读取结束时重新核对画布实例，避免异步恢复写进后来打开的画布。 */
export async function restoreCanvasClipboardForOwner(
    marker: string, alive: () => boolean, apply: (payload: CanvasNodesClipboard) => void,
    load = loadCanvasNodesClipboard,
) {
    if (!alive()) return false;
    const payload = await load(marker);
    if (!payload || !alive()) return false;
    apply(payload);
    return true;
}
