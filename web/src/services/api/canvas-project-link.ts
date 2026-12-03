import { createClientId } from "@/lib/client-id";
import { executeWorkspaceOperation } from "@/services/api/operations";

/**
 * 画布与项目的关联接口（`canvas.create`、`canvas.project.attach`）。
 * 同一意图重试必须复用 opId 与原参数，后端据此保证不留重复或孤立记录。
 * 前端只按 reason 分支，不解析 msg。
 */
export type CanvasAspectRatio = "16:9" | "9:16";

export type CanvasCreateParams = { canvasId: string; title: string; aspectRatio: CanvasAspectRatio; projectId?: string; folderId?: string };
export type CanvasCreateResult = { canvasId: string; projectId: string; title: string; revision: number; createdAt?: string; updatedAt?: string };

export type CanvasProjectAttachParams = { canvasId: string; expectedRevision: number } & ({ projectId: string; newProjectName?: never } | { projectId?: never; newProjectName: string });
export type CanvasProjectAttachResult = { canvasId: string; projectId: string; revision: number };

export const CANVAS_PROJECT_REASONS = {
    revisionConflict: "canvas_revision_conflict",
    projectConflict: "canvas_project_conflict",
    invalidParams: "invalid_params",
} as const;

/** 一次用户意图（opId + 参数）冻结后可安全重试。 */
export type CanvasOperationIntent<P> = { opId: string; params: P };

export function newCanvasOperationIntent<P>(prefix: string, params: P): CanvasOperationIntent<P> {
    return { opId: `${prefix}-${createClientId()}`, params };
}

/** 新建入口的意图：名称与画幅都没变就是同一次创建的重试，复用 opId 与 canvasId；否则开新意图。 */
export function nextCanvasCreateIntent(previous: CanvasOperationIntent<CanvasCreateParams> | null, input: { title: string; aspectRatio: CanvasAspectRatio }) {
    if (previous && previous.params.title === input.title && previous.params.aspectRatio === input.aspectRatio) return previous;
    return newCanvasOperationIntent<CanvasCreateParams>("canvas-create", { canvasId: createClientId(), title: input.title, aspectRatio: input.aspectRatio });
}

export async function createCanvasWithProject(intent: CanvasOperationIntent<CanvasCreateParams>, signal?: AbortSignal) {
    const response = await executeWorkspaceOperation<CanvasCreateResult>("canvas.create", intent, signal);
    if (!response.result?.canvasId || !response.result.projectId) throw new Error("画布创建结果缺少项目，请刷新项目列表确认");
    return response.result;
}

export async function attachCanvasToProject(intent: CanvasOperationIntent<CanvasProjectAttachParams>, signal?: AbortSignal) {
    const response = await executeWorkspaceOperation<CanvasProjectAttachResult>("canvas.project.attach", intent, signal);
    if (!response.result?.projectId) throw new Error("关联结果缺少项目，请刷新后查看画布是否已关联");
    return response.result;
}
