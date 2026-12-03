import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, App, Button, Input, Radio, Select } from "antd";
import { useEffect, useRef, useState } from "react";

import { AppModal } from "@/components/ui/product/app-modal/app-modal";
import { attachCanvasToProject, CANVAS_PROJECT_REASONS, newCanvasOperationIntent, type CanvasOperationIntent, type CanvasProjectAttachParams, type CanvasProjectAttachResult } from "@/services/api/canvas-project-link";
import { listProjects } from "@/services/api/projects";
import { ApiError } from "@/services/api/request";

type AttachMode = "existing" | "new";

export type CanvasProjectAttachFailure = { message: string; conflict: boolean };

/** 只按 reason 区分冲突与普通失败；后端已洗敏的 msg 原样展示，不用笼统文案掩盖。 */
export function describeCanvasProjectAttachError(error: unknown): CanvasProjectAttachFailure {
    const reason = error instanceof ApiError ? error.reason : undefined;
    const detail = error instanceof Error && error.message ? error.message : "关联失败，请重试";
    if (reason === CANVAS_PROJECT_REASONS.revisionConflict) {
        return { conflict: true, message: `这块画布刚被修改过，关联没有执行。请重新加载画布，确认后再关联。（${detail}）` };
    }
    if (reason === CANVAS_PROJECT_REASONS.projectConflict) {
        return { conflict: true, message: `这块画布已关联其他项目，未做改动。重新加载画布可查看当前关联。（${detail}）` };
    }
    return { conflict: false, message: detail };
}

export function CanvasProjectAttachDialog({ open, canvasId, canvasTitle, prepare, onClose, onAttached, onReloadCanvas }: {
    open: boolean;
    canvasId: string;
    canvasTitle: string;
    /** 关联前先把本地未提交的改动写回，返回最新的画布修订号。 */
    prepare: () => Promise<number>;
    onClose: () => void;
    /** 关联成功后由调用方刷新画布文档。 */
    onAttached: (result: CanvasProjectAttachResult) => Promise<void> | void;
    onReloadCanvas: () => Promise<void> | void;
}) {
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const [mode, setMode] = useState<AttachMode>("existing");
    const [projectId, setProjectId] = useState<string>();
    const [newName, setNewName] = useState(canvasTitle);
    const [submitting, setSubmitting] = useState(false);
    const [failure, setFailure] = useState<CanvasProjectAttachFailure | null>(null);
    const inFlight = useRef(false);
    // 普通失败后用同样的目标重试时复用 opId 与原参数；冲突后需重新确认，换新意图。
    const pendingIntent = useRef<CanvasOperationIntent<CanvasProjectAttachParams> | null>(null);
    const openRef = useRef(open);
    openRef.current = open;

    useEffect(() => {
        if (!open) return;
        setFailure(null);
        setNewName(canvasTitle);
    }, [open, canvasTitle]);

    const projects = useQuery({ queryKey: ["projects", "attach-options"], queryFn: () => listProjects(), enabled: open, retry: false });
    const options = (projects.data?.projects ?? [])
        .filter((row) => row.project.status !== "archived")
        .map((row) => ({ value: row.project.id, label: row.project.name }));
    useEffect(() => {
        if (open && !projects.isLoading && !options.length) setMode("new");
    }, [open, projects.isLoading, options.length]);

    const ready = mode === "existing" ? Boolean(projectId) : Boolean(newName.trim());

    const submit = async () => {
        if (!ready || inFlight.current) return;
        inFlight.current = true;
        setSubmitting(true);
        setFailure(null);
        try {
            const target = mode === "existing" ? { projectId: projectId! } : { newProjectName: newName.trim() };
            const previous = pendingIntent.current;
            const sameTarget = previous && previous.params.projectId === target.projectId && previous.params.newProjectName === target.newProjectName;
            const intent = sameTarget ? previous : newCanvasOperationIntent("canvas-attach", { canvasId, expectedRevision: await prepare(), ...target } as CanvasProjectAttachParams);
            pendingIntent.current = intent;
            let result: CanvasProjectAttachResult;
            try {
                result = await attachCanvasToProject(intent);
            } catch (error) {
                if (describeCanvasProjectAttachError(error).conflict) pendingIntent.current = null;
                throw error;
            }
            pendingIntent.current = null;
            await onAttached(result);
            await queryClient.invalidateQueries({ predicate: (query) => query.queryKey[0] === "projects" || query.queryKey.includes(result.projectId) || query.queryKey.includes(canvasId) });
            const name = (mode === "new" ? newName.trim() : options.find((item) => item.value === projectId)?.label) || "项目";
            message.success(`已关联到「${name}」，角色卡与配音现在可用`);
            if (openRef.current) onClose();
        } catch (error) {
            if (openRef.current) setFailure(describeCanvasProjectAttachError(error));
        } finally {
            inFlight.current = false;
            setSubmitting(false);
        }
    };

    return (
        <AppModal title="关联到项目" open={open} okText="关联" confirmLoading={submitting} okButtonProps={{ disabled: !ready }} onOk={() => void submit()}
            onCancel={() => { if (!inFlight.current) onClose(); }} cancelButtonProps={{ disabled: submitting }}>
            <div className="grid gap-3" data-canvas-keyboard-scope>
                <p className="m-0 text-sm text-[var(--user-ink-muted)]">关联后，这块画布的角色和设定集会并入项目，已有角色卡沿用原音色与素材。</p>
                <Radio.Group value={mode} onChange={(event) => setMode(event.target.value as AttachMode)} disabled={submitting}>
                    <Radio value="existing" disabled={!options.length}>已有项目</Radio>
                    <Radio value="new">新建项目</Radio>
                </Radio.Group>
                {mode === "existing" ? (
                    <Select aria-label="选择项目" showSearch optionFilterProp="label" placeholder={projects.isLoading ? "正在读取项目…" : "选择要关联的项目"} loading={projects.isLoading}
                        value={projectId} options={options} onChange={setProjectId} disabled={submitting} />
                ) : (
                    <Input aria-label="新项目名称" placeholder="项目名称" value={newName} maxLength={120} onChange={(event) => setNewName(event.target.value)} disabled={submitting} />
                )}
                {projects.isError ? <Alert type="error" showIcon title={projects.error instanceof Error ? projects.error.message : "项目列表读取失败"} /> : null}
                {failure ? (
                    <Alert type={failure.conflict ? "warning" : "error"} showIcon role="alert" title={failure.message}
                        action={failure.conflict ? <Button size="small" onClick={() => void onReloadCanvas()}>重新加载画布</Button> : undefined} />
                ) : null}
            </div>
        </AppModal>
    );
}
