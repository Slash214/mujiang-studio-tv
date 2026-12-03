/**
 * 只有不带子页面的 /projects/:id 是画布别名；带子页面（设置、章节、制作流程等）的是业务项目页，
 * 不能当画布 ID 跳到 /canvas，否则会显示 record not found。
 */
export function projectRouteCanvasRedirect(params: { projectId?: string; view?: string; chapterId?: string; unitId?: string }) {
    const { projectId, view, chapterId, unitId } = params;
    return projectId && !view && !chapterId && !unitId ? `/canvas/${projectId}` : undefined;
}
