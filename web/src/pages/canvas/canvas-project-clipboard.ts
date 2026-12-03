type PastePosition = { x: number; y: number };

export async function pasteCanvasAtPosition(
    position: PastePosition,
    options: {
        shouldPreferCopiedNodes: () => boolean;
        pasteCopiedNodes: (position: PastePosition) => boolean;
        pasteSystemClipboard: (position: PastePosition, onMarker: (marker: string) => Promise<void>) => Promise<boolean> | boolean;
        restoreCopiedNodes: (marker: string) => Promise<boolean>;
        warn: (content: string) => void;
    },
) {
    try {
        const handled = await options.pasteSystemClipboard(position, async (marker) => {
            if (await options.restoreCopiedNodes(marker)) options.pasteCopiedNodes(position);
        });
        if (handled) return;
    } catch {
        // 读取权限被拒绝时，没有可核对的系统标记；仅使用本页内存。
        if (options.pasteCopiedNodes(position)) return;
        options.warn("无法读取剪贴板内容");
        return;
    }
    if (!options.shouldPreferCopiedNodes() || !options.pasteCopiedNodes(position)) options.warn("无法读取剪贴板内容");
}
