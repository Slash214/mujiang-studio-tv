export type CanvasWorkspaceProjectRecord = {
    id: string;
    createdAt: string;
    updatedAt: string;
    workspaceProjectId?: string;
};

/**
 * Legacy canvas documents predate project grouping. Treating a missing owner
 * as the canvas itself prevents unrelated historical canvases from collapsing
 * into one project during hydration.
 */
export function canvasWorkspaceProjectId(canvas: Pick<CanvasWorkspaceProjectRecord, "id" | "workspaceProjectId">) {
    return canvas.workspaceProjectId?.trim() || canvas.id;
}

export function listCanvasWorkspaceProjectCanvases<T extends CanvasWorkspaceProjectRecord>(canvases: readonly T[], currentCanvasId: string): T[] {
    const current = canvases.find((canvas) => canvas.id === currentCanvasId);
    if (!current) return [];
    const workspaceProjectId = canvasWorkspaceProjectId(current);
    return canvases
        .filter((canvas) => canvasWorkspaceProjectId(canvas) === workspaceProjectId)
        .slice()
        .sort((left, right) => {
            if (left.id === workspaceProjectId) return -1;
            if (right.id === workspaceProjectId) return 1;
            return compareCanvasCreationOrder(left, right);
        });
}

export function listCanvasWorkspaceProjectRoots<T extends CanvasWorkspaceProjectRecord>(canvases: readonly T[]): T[] {
    const groups = new Map<string, T[]>();
    for (const canvas of canvases) {
        const workspaceProjectId = canvasWorkspaceProjectId(canvas);
        const group = groups.get(workspaceProjectId);
        if (group) group.push(canvas);
        else groups.set(workspaceProjectId, [canvas]);
    }
    return [...groups.entries()].map(([workspaceProjectId, group]) =>
        group.find((canvas) => canvas.id === workspaceProjectId)
        || group.slice().sort(compareCanvasCreationOrder)[0],
    );
}

/** Collect media across every canvas in the workspace, before choosing a cover. */
export function previewNodesForWorkspaceProject<T extends CanvasWorkspaceProjectRecord & { nodes: Array<{ type: string; metadata?: { storageKey?: string; content?: string; previewContent?: string; videoPreview?: { content?: string; storageKey?: string } } }> }>(canvases: readonly T[], projectId: string): T["nodes"] {
    return canvases
        .filter((canvas) => canvasWorkspaceProjectId(canvas) === projectId)
        .flatMap((canvas) => canvas.nodes)
        .filter((node) => (node.type === "image" || node.type === "video") && Boolean(node.metadata?.storageKey || node.metadata?.content || node.metadata?.previewContent || node.metadata?.videoPreview?.content || node.metadata?.videoPreview?.storageKey)) as T["nodes"];
}

export function canvasIdsForWorkspaceProjects<T extends CanvasWorkspaceProjectRecord>(canvases: readonly T[], selectedCanvasIds: readonly string[]): string[] {
    const selectedWorkspaceProjectIds = new Set(selectedCanvasIds.flatMap((id) => {
        const canvas = canvases.find((item) => item.id === id);
        return canvas ? [canvasWorkspaceProjectId(canvas)] : [];
    }));
    return canvases
        .filter((canvas) => selectedWorkspaceProjectIds.has(canvasWorkspaceProjectId(canvas)))
        .slice()
        .sort((left, right) => {
            const leftProject = canvasWorkspaceProjectId(left);
            const rightProject = canvasWorkspaceProjectId(right);
            if (leftProject === rightProject) {
                if (left.id === leftProject) return -1;
                if (right.id === rightProject) return 1;
            }
            return compareCanvasCreationOrder(left, right);
        })
        .map((canvas) => canvas.id);
}

export function resolveWorkspaceExportCanvasIds<T extends CanvasWorkspaceProjectRecord>(
    canvases: readonly T[],
    canvasIds: readonly string[],
    options: { singleCanvasOnly?: boolean } = {},
): string[] {
    const validIds = [...new Set(canvasIds.filter(Boolean))];
    if (options.singleCanvasOnly) return validIds;
    const knownIds = new Set(canvases.map((canvas) => canvas.id));
    const resolved = canvasIdsForWorkspaceProjects(canvases, validIds);
    const unresolved = validIds.filter((id) => !knownIds.has(id));
    return [...new Set([...resolved, ...unresolved])];
}

export function resolveCanvasWorkspaceProjectTitle<T extends CanvasWorkspaceProjectRecord & { title?: string }>(
    canvases: readonly T[],
    canvasId: string,
    fallback = "未命名项目",
): string {
    const current = canvases.find((canvas) => canvas.id === canvasId);
    if (!current) return fallback;
    const root = listCanvasWorkspaceProjectCanvases(canvases, canvasId)[0] || current;
    return root.title?.trim() || current.title?.trim() || fallback;
}

function compareCanvasCreationOrder(left: CanvasWorkspaceProjectRecord, right: CanvasWorkspaceProjectRecord) {
    const created = left.createdAt.localeCompare(right.createdAt);
    return created || left.id.localeCompare(right.id);
}

/** 画布顶栏标题：优先画布名称，其次所属项目名称，都没有时才显示占位。 */
export function canvasWorkspaceDisplayTitle(workspaceTitle?: string, linkedProjectName?: string) {
    const own = workspaceTitle?.trim();
    if (own && own !== "未命名项目") return own;
    return linkedProjectName?.trim() || "未命名工作区";
}

/**
 * 空白且未命名的项目（画布库里的一张卡）：整组画布都没有节点，且项目和画布都保留默认标题。
 * 摘要模式下节点数未知的画布不算空，宁可漏选也不误删。返回要删除的全部画布 ID 和卡片数。
 */
export function emptyUntitledWorkspaceCanvases<T extends CanvasWorkspaceProjectRecord & { title?: string; canvasTitle?: string; nodes: unknown[]; summaryOnly?: boolean; summaryNodeCount?: number }>(canvases: readonly T[]) {
    const nodeCount = (canvas: T) => (canvas.summaryOnly ? canvas.summaryNodeCount : canvas.nodes.length);
    const isDefaultTitle = (value?: string) => !value?.trim() || /^(未命名(项目|画布|工作区)?|画布\s*\d+)$/.test(value.trim());
    const roots = listCanvasWorkspaceProjectRoots(canvases).filter((root) => {
        if (!isDefaultTitle(root.title)) return false;
        const projectId = canvasWorkspaceProjectId(root);
        return canvases.filter((canvas) => canvasWorkspaceProjectId(canvas) === projectId).every((canvas) => nodeCount(canvas) === 0 && isDefaultTitle(canvas.title) && isDefaultTitle(canvas.canvasTitle));
    });
    return { canvasIds: canvasIdsForWorkspaceProjects(canvases, roots.map((root) => root.id)), projectCount: roots.length };
}
