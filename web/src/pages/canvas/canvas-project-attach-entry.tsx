import { Link2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";

import { CanvasProjectAttachDialog } from "@/components/canvas/canvas-project-attach-dialog";
import type { CanvasProjectLinkContextValue } from "@/components/canvas/canvas-project-link-context";

export { CanvasProjectLinkContext } from "@/components/canvas/canvas-project-link-context";
import { refreshLocalCanvasProjectIfChanged, syncLocalCanvasProjectToBackend } from "@/services/local-workspace-repository";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { projectReferenceAssets } from "@/lib/canvas/canvas-project-reference-assets";
import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";
import type { CanvasNodeData } from "@/types/canvas";

/**
 * 旧独立画布的「关联到项目」入口：顶部提示条 + 画布菜单共用一个弹窗。
 * 已关联、只读或画布未加载时不渲染提示条。
 */
export function useCanvasProjectAttach({ canvasId, canvasTitle, linkedProjectId, enabled, readOnly, openProjectAssets, projectDetail, insertProjectAssets }: {
    canvasId: string;
    canvasTitle: string;
    linkedProjectId?: string;
    enabled: boolean;
    readOnly: boolean;
    openProjectAssets: (category: "character") => void;
    projectDetail?: ProjectDetail;
    insertProjectAssets?: (assets: ProjectAsset[]) => Promise<CanvasNodeData[]>;
}) {
    const [open, setOpen] = useState(false);
    const available = enabled && Boolean(canvasId) && !linkedProjectId;
    const prepare = useCallback(async () => {
        await syncLocalCanvasProjectToBackend(canvasId);
        return useCanvasStore.getState().projects.find((project) => project.id === canvasId)?.revision ?? 0;
    }, [canvasId]);
    const reload = useCallback(async () => {
        await refreshLocalCanvasProjectIfChanged(canvasId);
    }, [canvasId]);

    const banner = available ? (
        <div className="canvas-project-attach-banner pointer-events-auto" data-canvas-no-zoom role="status">
            <button type="button" className="canvas-project-attach-banner-button" onClick={() => setOpen(true)}>
                <Link2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span>这块画布还没关联项目，角色卡和配音不可用，点此关联</span>
            </button>
        </div>
    ) : null;

    const dialog = canvasId ? (
        <CanvasProjectAttachDialog open={open} canvasId={canvasId} canvasTitle={canvasTitle} prepare={prepare} onClose={() => setOpen(false)}
            onAttached={reload} onReloadCanvas={reload} />
    ) : null;

    // 深层节点面板（配音节点、分镜行关联）用：已关联时可加角色卡和项目资产，未关联时引导关联。
    const linkContext = useMemo<CanvasProjectLinkContextValue>(() => ({
        linkedProjectId: linkedProjectId || undefined,
        openProjectCharacters: linkedProjectId && !readOnly ? () => openProjectAssets("character") : undefined,
        openAttachProject: available ? () => setOpen(true) : undefined,
        projectAssets: linkedProjectId ? projectReferenceAssets(projectDetail) : undefined,
        insertProjectAssets: linkedProjectId && !readOnly ? insertProjectAssets : undefined,
    }), [available, insertProjectAssets, linkedProjectId, openProjectAssets, projectDetail, readOnly]);

    return { available, openAttach: () => setOpen(true), banner, dialog, linkContext };
}
