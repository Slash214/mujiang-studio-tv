import { pendingStoryboardImageRows } from "@/lib/canvas/canvas-generation-batch";
import { findAvailableGenerationGroupPosition } from "@/lib/canvas/canvas-generation-layout";
import { useQuery } from "@tanstack/react-query";
import { getProjectCore } from "@/services/api/projects";
import { localTextToImage, storyboardImageSettings } from "@/mujiang/comfyui/image-workflows";
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";
import { nanoid } from "nanoid";

import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { equalSerializedValue } from "@/lib/canvas/canvas-node-metadata-contract";
import {
    backendProviderConfig,
    buildGenerationConfig,
    generationTaskMetadata,
    resetGenerationTaskMetadata,
} from "@/lib/canvas/canvas-project-generation";
import {
    cinematicStoryboardColumns,
    createCanvasNode,
    createStoryboardRow,
    buildCanvasStoryboardExecutionPrompt,
    composeStoryboardSourcePrompt,
    storyboardPromptTemplateMetadata,
} from "@/lib/canvas/canvas-project-domain";
import { buildNodeMentionReferences } from "@/lib/canvas/canvas-resource-references";
import { buildStoryboardAssetCatalog } from "@/lib/canvas/canvas-storyboard-assets";
import { storyboardRowsFromTask } from "@/lib/canvas/canvas-storyboard-result";
import { resolveStoryboardGenerationContext } from "@/lib/canvas/canvas-storyboard-context";
import { captureRows } from "@/mujiang/storyboard/continuity-current";
import { groupsAtCuts } from "@/mujiang/storyboard/continuity-groups";
import { continuityPlan, hasIncompleteContinuityRun } from "@/mujiang/storyboard/continuity";
import { makeRevisionNode, type ShotRevision } from "@/mujiang/storyboard/continuity-replay";
import { compiledT8Row, t8RowInput } from "@/mujiang/storyboard/t8-row-prompt";
import { H3_ALLROUND_WORKFLOW_ID, workflowIdFromPluginModel } from "@/mujiang/comfyui/contract";
import { continuityModel } from "@/mujiang/storyboard/continuity-model";
import { storyboardCostTargets } from "@/lib/canvas/canvas-storyboard-cost";
// MUJIANG:BEGIN
import { reconcileStoryboardTargetConnections, storyboardComposerContent, storyboardRowReferenceNodeIds } from "@/lib/canvas/canvas-storyboard-materializer";
import { storyboardVideoNodePatch, storyboardVideoSettings, syncStoryboardRows } from "@/mujiang/storyboard/video-defaults";
// MUJIANG:END
import { generationErrorMessage } from "@/lib/generation-error";
import { navigateToSettings } from "@/lib/settings-navigation";
import { estimateGenerationCost, type CostEstimateTarget } from "@/services/api/cost-estimate";
import type { Skill } from "@/services/api/skills";
import { createGenerationTask, waitForGenerationTask } from "@/services/api/task-center";
import { skillRuntime } from "@/services/skill-runtime";
import { submitStoryboardTask } from "@/services/storyboard-submission";
import { getActiveUserScope } from "@/lib/user-scope";
import { modelDisplayName, resolveModelRequestConfig, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { workspaceCapabilities } from "@/services/workspace-mode";
import type { CanvasPageUiStoreHook } from "@/stores/canvas/use-canvas-page-ui-store";
import {
    CanvasNodeType,
    type CanvasConnection,
    type CanvasGenerationBatchMode,
    type CanvasNodeData,
    type StoryboardRow,
} from "@/types/canvas";

type UseCanvasStoryboardOptions = {
    pageUi: CanvasPageUiStoreHook;
    projectId: string;
    domainProjectId?: string;
    addedSkills: Skill[];
    nodesRef: { current: CanvasNodeData[] };
    connectionsRef: { current: CanvasConnection[] };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    setConnections: Dispatch<SetStateAction<CanvasConnection[]>>;
    enqueueGenerationBatch: (sourceNodeId: string, mode: CanvasGenerationBatchMode, targets: Array<{ rowId: string; nodeId: string }>, options?: { concurrency?: number }) => string | undefined;
    startGenerationRequest: (targetNodeId: string, originNodeId: string, runningId?: string, controller?: AbortController) => AbortController;
    finishGenerationRequest: (targetNodeId: string, controller: AbortController) => void;
};

const NODE_STATUS_IDLE = "idle" as const;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;

export function useCanvasStoryboard({
    pageUi,
    projectId,
    domainProjectId,
    addedSkills,
    nodesRef,
    connectionsRef,
    setNodes,
    setConnections,
    enqueueGenerationBatch,
    startGenerationRequest,
    finishGenerationRequest,
}: UseCanvasStoryboardOptions) {
    const { message, modal } = App.useApp();
    const effectiveConfig = useEffectiveConfig();
    const projectDefaults = useQuery({ queryKey: ["project-core", domainProjectId],
        queryFn: () => getProjectCore(domainProjectId!), enabled: Boolean(domainProjectId) });
    const localMode = workspaceCapabilities().local;
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const storyboardRequests = useRef(new Set<string>());
    const storyboardLifetime = useRef(new AbortController());
    useEffect(() => {
        const controller = new AbortController();
        storyboardLifetime.current = controller;
        return () => controller.abort();
    }, [projectId]);

    // MUJIANG:BEGIN
    const confirmGenerationSubmission = useCallback(async (count: number, model: string | string[], taskLabel: string, costTargets: CostEstimateTarget[] = []) => {
        if (!count) return false;
        const cost = costTargets.length
            ? await estimateGenerationCost(costTargets, storyboardLifetime.current.signal).then((estimate) => estimate.summary.text, () => "预计费用：暂时算不出，按所选渠道实际计费")
            : "";
        return new Promise<boolean>((resolve) => {
            modal.confirm({
                title: `确认提交 ${count} 个${taskLabel}任务`,
                content: [`任务数：${count}；模型：${(Array.isArray(model) ? model : [model]).map((key) => modelDisplayName(effectiveConfig, key)).join("、")}`, cost, localMode ? "确认后将提交到本地任务队列" : `将提交 ${count} 个外部模型任务`].filter(Boolean).join("。") + "。",
                okText: "确认生成",
                cancelText: "取消",
                centered: true,
                onOk: () => resolve(true),
                onCancel: () => resolve(false),
            });
        });
    }, [effectiveConfig, localMode, modal]);
    // MUJIANG:END

    const updateScriptRows = useCallback((nodeId: string, updater: (rows: StoryboardRow[]) => StoryboardRow[]) => {
        const currentNodes = nodesRef.current;
        const currentConnections = connectionsRef.current;
        const scriptNode = currentNodes.find((node) => node.id === nodeId);
        if (!scriptNode) return;
        const previousRows = scriptNode.metadata?.storyboard?.rows || [];
        const nextRows = updater(previousRows);
        // MUJIANG:BEGIN
        const synced = syncStoryboardRows(scriptNode, previousRows, nextRows, currentNodes, currentConnections);
        if (synced.connections !== currentConnections) {
            connectionsRef.current = synced.connections;
            setConnections(synced.connections);
        }
        if (synced.nodes !== currentNodes) {
            nodesRef.current = synced.nodes;
            setNodes(synced.nodes);
        }
        // MUJIANG:END
    }, [connectionsRef, nodesRef, setConnections, setNodes]);

    const replaceScriptRows = useCallback((nodeId: string, rows: StoryboardRow[]) => {
        const rowIds = new Set(rows.map((row) => `row:${row.id}`));
        const storyboardRowIds = new Set(rows.map((row) => row.id));
        const previousRows = new Map((nodesRef.current.find((node) => node.id === nodeId)?.metadata?.storyboard?.rows || []).map((row) => [row.id, row]));
        const nextRows = rows.map((row) => invalidateEditedPromptVariables(previousRows.get(row.id), row));
        const filteredConnections = connectionsRef.current
            .filter((connection) => connection.fromNodeId !== nodeId && connection.toNodeId !== nodeId || !connection.storyboardRowId || storyboardRowIds.has(connection.storyboardRowId))
            .filter((connection) => connection.fromNodeId !== nodeId || !connection.fromHandleId?.startsWith("row:") || rowIds.has(connection.fromHandleId))
            .filter((connection) => connection.toNodeId !== nodeId || !connection.toHandleId?.startsWith("row:") || rowIds.has(connection.toHandleId));
        if (filteredConnections.length !== connectionsRef.current.length) {
            connectionsRef.current = filteredConnections;
            setConnections(filteredConnections);
        }
        updateScriptRows(nodeId, () => nextRows);
    }, [connectionsRef, nodesRef, setConnections, updateScriptRows]);

    const addScriptRow = useCallback((nodeId: string) => {
        updateScriptRows(nodeId, (rows) => [...rows, createStoryboardRow(rows.length + 1)]);
    }, [updateScriptRows]);

    const updateScriptRow = useCallback((nodeId: string, rowId: string, patch: Partial<StoryboardRow>) => {
        updateScriptRows(nodeId, (rows) => rows.map((row) => row.id === rowId ? invalidateEditedPromptVariables(row, { ...row, ...patch }) : row));
    }, [updateScriptRows]);

    const removeScriptRow = useCallback((nodeId: string, rowId: string) => {
        const node = nodesRef.current.find((item) => item.id === nodeId);
        const rows = (node?.metadata?.storyboard?.rows || []).filter((row) => row.id !== rowId).map((row, index) => ({ ...row, shotNumber: index + 1 }));
        replaceScriptRows(nodeId, rows);
    }, [nodesRef, replaceScriptRows]);

    const generateScriptRows = useCallback(async (nodeId: string, prompt: string, callerSignal?: AbortSignal) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        if (!scriptNode) return;
        const mentionReferences = buildNodeMentionReferences(scriptNode, nodesRef.current, connectionsRef.current);
        const expandedPrompt = composeStoryboardSourcePrompt(prompt, mentionReferences, nodesRef.current);
        if (!expandedPrompt) return;
        if (storyboardRequests.current.has(nodeId) || scriptNode.metadata?.status === NODE_STATUS_LOADING) { message.warning("当前分镜正在处理，请等待原任务完成"); return false; }
        const lifetimeSignal = storyboardLifetime.current.signal;
        // 拆镜登记为画布上的进行中请求：切换画布、同一节点上发起新请求时随之取消。
        const requestController = new AbortController();
        const signal = AbortSignal.any([lifetimeSignal, requestController.signal, ...(callerSignal ? [callerSignal] : [])]);
        const scope = getActiveUserScope();
        const originalRows = JSON.stringify(scriptNode.metadata?.storyboard?.rows || []);
        const assertCurrent = () => {
            signal.throwIfAborted();
            const current = nodesRef.current.find((node) => node.id === nodeId);
            if (getActiveUserScope() !== scope || !current || JSON.stringify(current.metadata?.storyboard?.rows || []) !== originalRows) throw new Error("画布、账号或分镜内容已变化，未覆盖现有镜头，请重新读取后处理");
        };
        let storyboardContext: ReturnType<typeof resolveStoryboardGenerationContext>;
        try {
            storyboardContext = resolveStoryboardGenerationContext(nodesRef.current, {
                requireStyle: scriptNode.metadata?.workflowKind === "storyboard",
            });
        } catch (error) {
            message.warning(error instanceof Error ? error.message : "分镜上下文不完整");
            return;
        }
        const shotDuration = scriptNode.metadata?.storyboardShotDuration || "auto";
        const shotDurationSeconds = shotDuration === "auto" ? 0 : Number(shotDuration);
        const shotCount = scriptNode.metadata?.storyboardShotCount || "auto";
        const requestedShotCount = shotCount === "auto" ? 0 : Number(shotCount);
        const generationConfig = buildGenerationConfig(effectiveConfig, scriptNode, "text");
        if (!isAiConfigReady(generationConfig, generationConfig.model)) {
            navigateToSettings({ continueCreation: true });
            return;
        }
        storyboardRequests.current.add(nodeId);
        startGenerationRequest(nodeId, nodeId, nodeId, requestController);
        try {
            const skillExecution = await skillRuntime.prepare({
                profile: "shortDrama",
                prompt: expandedPrompt,
                skills: addedSkills,
            });
            assertCurrent();
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, composerContent: prompt, status: NODE_STATUS_LOADING, taskStage: "正在创建任务", taskProgress: 0, errorDetails: undefined, resultOrigin: undefined, fileUploadAttemptId: undefined, ...skillExecution.metadata } } : node));
            assertCurrent();
            const canvasAssets = buildStoryboardAssetCatalog(nodesRef.current);
            const executionPrompt = buildCanvasStoryboardExecutionPrompt({
                preparedPrompt: skillExecution.prompt,
                projectStyle: storyboardContext.projectStyle,
                characters: storyboardContext.characters,
                canvasAssets,
                shotDurationSeconds,
                shotCount: requestedShotCount,
            });
            const request = {
                projectId,
                type: "canvas_text",
                operation: "storyboard",
                prompt: executionPrompt,
                model: generationConfig.model,
                input: {
                    mode: "text",
                    prompt: executionPrompt,
                    canvasAssets,
                    requirements: "输出可直接编辑并用于批量生成图片和视频的分镜表。",
                    ...(storyboardContext.projectStyle ? { projectStyle: storyboardContext.projectStyle } : {}),
                    characters: storyboardContext.characters,
                    shotDurationSeconds,
                    shotCount: requestedShotCount,
                    config: backendProviderConfig(generationConfig),
                    metadata: { nodeId, ...skillExecution.metadata },
                },
            };
            const managed = Boolean(resolveModelRequestConfig(generationConfig, generationConfig.model).channelId);
            const task = managed ? await submitStoryboardTask(request, { signal, assertCurrent, confirm: (submission) => localMode ? Promise.resolve(true) : new Promise<boolean>((resolve) => {
                const execution = submission.execution;
                const dialog = modal.confirm({
                    title: "确认生成分镜",
                    content: `使用 ${modelDisplayName(effectiveConfig, execution.model)} 拆分镜头。${(scriptNode.metadata?.storyboard?.rows || []).length ? "本次将替换现有分镜行，原图片视频保留，镜头关联需要重新核对。" : "确认后生成可编辑的分镜表。"}`,
                    okText: "确认生成", cancelText: "取消", centered: true,
                    onOk: () => resolve(true), onCancel: () => resolve(false),
                    afterClose: () => signal.removeEventListener("abort", cancel),
                });
                const cancel = () => { dialog.destroy(); resolve(false); };
                signal.addEventListener("abort", cancel, { once: true });
                if (signal.aborted) cancel();
            }) }) : await (async () => {
                const confirmed = await confirmGenerationSubmission(1, generationConfig.model, `专业拆镜${(scriptNode.metadata?.storyboard?.rows || []).length ? "（替换现有镜头，保留原媒体）" : ""}`);
                if (!confirmed) return undefined;
                assertCurrent();
                return createGenerationTask(request);
            })();
            if (!task) {
                if (!signal.aborted && scope === getActiveUserScope()) setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: scriptNode.metadata?.status || NODE_STATUS_IDLE, taskStage: undefined } } : node));
                return false;
            }
            assertCurrent();
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, ...generationTaskMetadata(task), status: NODE_STATUS_LOADING } } : node));
            const completed = await waitForGenerationTask(task.id, {
                initialTask: task,
                signal,
                useTextEvents: true,
                onTaskUpdate: (next) => {
                    if (!signal.aborted && scope === getActiveUserScope()) {
                        setNodes((current) => {
                            let changed = false;
                            const mapped = current.map((node) => {
                                if (node.id !== nodeId) return node;
                                const nextMetadata = { ...node.metadata, ...generationTaskMetadata(next), status: NODE_STATUS_LOADING };
                                if (equalSerializedValue(node.metadata, nextMetadata)) return node;
                                changed = true;
                                return { ...node, metadata: nextMetadata };
                            });
                            return changed ? mapped : current;
                        });
                    }
                },
            });
            const result = storyboardRowsFromTask(completed);
            assertCurrent();
            replaceScriptRows(nodeId, result.rows);
            setNodes((current) => current.map((node) => node.id === nodeId ? {
                ...node,
                title: result.title || node.title,
                metadata: {
                    ...node.metadata,
                    status: NODE_STATUS_SUCCESS,
                    errorDetails: undefined,
                    resultOrigin: undefined,
                    fileUploadAttemptId: undefined,
                    ...generationTaskMetadata(completed),
                    content: undefined,
                    storyboard: {
                        rows: result.rows,
                        visibleColumns: cinematicStoryboardColumns(node.metadata?.storyboard?.visibleColumns),
                        referenceNodeIds: node.metadata?.storyboard?.referenceNodeIds || [],
                    },
                },
            } : node));
            message.success(`已生成 ${result.rows.length} 个镜头`);
            return true;
        } catch (error) {
            if (signal.aborted || scope !== getActiveUserScope()) return false;
            const details = generationErrorMessage(error);
            setNodes((current) => current.map((node) => node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: details } } : node));
            message.error(details);
            return false;
        } finally {
            // 被同一节点上的新请求接替时，节点归新请求，这里不再改它的状态。
            if (signal.aborted && !lifetimeSignal.aborted && !requestController.signal.aborted && scope === getActiveUserScope()) setNodes((current) => current.map((node) => {
                if (node.id !== nodeId) return node;
                const active = node.metadata?.taskStatus === "queued" || node.metadata?.taskStatus === "running";
                return { ...node, metadata: { ...node.metadata, status: active ? NODE_STATUS_LOADING : NODE_STATUS_IDLE, taskStage: active ? "已提交后台任务，等待结果" : undefined } };
            }));
            storyboardRequests.current.delete(nodeId);
            finishGenerationRequest(nodeId, requestController);
        }
    }, [addedSkills, confirmGenerationSubmission, connectionsRef, effectiveConfig, finishGenerationRequest, isAiConfigReady, localMode, message, modal, nodesRef, projectId, replaceScriptRows, setNodes, startGenerationRequest]);

    const ensureScriptImageNodes = useCallback((nodeId: string, rowIds: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = (scriptNode?.metadata?.storyboard?.rows || []).filter((row) => rowIds.includes(row.id));
        if (!scriptNode || !rows.length) return [];
        if (domainProjectId && !projectDefaults.data) {
            message.warning("尚未读取项目画幅，请稍后重试");
            return [];
        }
        const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
        const startX = scriptNode.position.x + scriptNode.width + 120;
        const nextNodes = [...nodesRef.current];
        let nextConnections = [...connectionsRef.current];
        const targets: Array<{ row: StoryboardRow; node: CanvasNodeData; prompt: string }> = [];
        rows.forEach((row, index) => {
            const prompt = (row.imageGenerationPrompt || row.plotDescription).trim();
            const existing = row.imageNodeId ? nextNodes.find((node) => node.id === row.imageNodeId && node.type === CanvasNodeType.Image) : undefined;
            const existingMetadata = existing?.metadata?.content ? existing.metadata : resetGenerationTaskMetadata(existing?.metadata);
            const referenceIds = storyboardRowReferenceNodeIds(scriptNode, row, nextNodes, nextConnections, false, existing?.id, CanvasNodeType.Image);
            const settings = storyboardImageSettings(row, existing?.metadata, effectiveConfig, projectDefaults.data?.project);
            const composerContent = localTextToImage(settings.model) ? prompt : storyboardComposerContent(prompt, referenceIds, nextNodes);
            const imageNode = existing
                ? { ...existing, metadata: { ...existingMetadata, prompt, composerContent, ...settings, ...storyboardPromptTemplateMetadata(row, "image"), workflowKind: "shot" as const, workflowTitle: `镜头 ${row.shotNumber} 分镜图`, shotIndex: row.shotNumber } }
                : createCanvasNode(CanvasNodeType.Image, { x: startX + imageSpec.width / 2, y: scriptNode.position.y + index * (imageSpec.height + 36) + imageSpec.height / 2 }, { prompt, composerContent, ...settings, ...storyboardPromptTemplateMetadata(row, "image"), workflowKind: "shot", workflowTitle: `镜头 ${row.shotNumber} 分镜图`, shotIndex: row.shotNumber, status: NODE_STATUS_IDLE });
            if (!existing) {
                imageNode.title = `镜头 ${row.shotNumber} · 分镜图`;
                imageNode.position = findAvailableGenerationGroupPosition(nextNodes, imageNode.position, imageNode);
                nextNodes.push(imageNode);
            } else {
                const existingIndex = nextNodes.findIndex((node) => node.id === existing.id);
                nextNodes[existingIndex] = imageNode;
            }
            nextConnections = reconcileStoryboardTargetConnections(nextConnections, scriptNode, row, imageNode.id, referenceIds);
            targets.push({ row, node: imageNode, prompt });
        });
        const imageNodeByRowId = new Map(targets.map((target) => [target.row.id, target.node.id]));
        const scriptIndex = nextNodes.findIndex((node) => node.id === scriptNode.id);
        nextNodes[scriptIndex] = {
            ...scriptNode,
            metadata: {
                ...scriptNode.metadata,
                storyboard: {
                    rows: (scriptNode.metadata?.storyboard?.rows || []).map((row) => ({ ...row, imageNodeId: imageNodeByRowId.get(row.id) || row.imageNodeId })),
                    visibleColumns: scriptNode.metadata?.storyboard?.visibleColumns || ["shotNumber", "durationSeconds", "videoMotionPrompt", "dialogue", "assets"],
                    referenceNodeIds: scriptNode.metadata?.storyboard?.referenceNodeIds || [],
                },
            },
        };
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        return targets;
    }, [connectionsRef, nodesRef, setConnections, setNodes, effectiveConfig, domainProjectId, projectDefaults.data, message]);

    const createScriptImageNodes = useCallback((nodeId: string, rowIds?: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = scriptNode?.metadata?.storyboard?.rows || [];
        const selectedRows = rowIds?.length ? rows.filter((row) => rowIds.includes(row.id)) : rows;
        if (!scriptNode || !selectedRows.length) return;
        const missing = selectedRows.filter((row) => !(row.imageGenerationPrompt || row.plotDescription).trim());
        if (missing.length) return message.warning(`有 ${missing.length} 个镜头缺少画面描述或图片提示词`);
        const createdCount = selectedRows.filter((row) => !row.imageNodeId || !nodesRef.current.some((node) => node.id === row.imageNodeId && node.type === CanvasNodeType.Image)).length;
        ensureScriptImageNodes(nodeId, selectedRows.map((row) => row.id));
        message.success(createdCount ? `已创建 ${createdCount} 个图片节点` : "已同步现有图片节点的提示词");
    }, [ensureScriptImageNodes, message, nodesRef]);

    const generateScriptImages = useCallback(async (nodeId: string, rowIds: string[]) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = (scriptNode?.metadata?.storyboard?.rows || []).filter((row) => rowIds.includes(row.id));
        if (!scriptNode || !rows.length) return;
        const targetRows = pendingStoryboardImageRows(rows, nodesRef.current, scriptNode.metadata?.generationBatches || []);
        if (targetRows.some(row => !(row.imageGenerationPrompt || row.plotDescription).trim())) return message.warning("待生成镜头缺少画面描述或图片提示词");
        if (!targetRows.length) return message.info("所选分镜图已生成或正在生成");
        if (domainProjectId && !projectDefaults.data) return message.warning("尚未读取项目画幅，请稍后重试");
        const planned = targetRows.map(row => {
            const existing = nodesRef.current.find(node => node.id === row.imageNodeId);
            return {...row, imageModel: storyboardImageSettings(row, existing?.metadata, effectiveConfig, projectDefaults.data?.project).model};
        });
        const models = [...new Set(planned.map(row => row.imageModel || buildGenerationConfig(effectiveConfig, undefined, "image").model))];
        if (models.some(model => !isAiConfigReady(effectiveConfig, model))) return navigateToSettings({ continueCreation: true });
        if (!await confirmGenerationSubmission(planned.length, models, "图片生成",
            storyboardCostTargets(effectiveConfig, "image", scriptNode, planned, nodesRef.current, connectionsRef.current, "", projectDefaults.data?.project))) return;
        const latest = nodesRef.current.find(node => node.id === nodeId);
        if (!latest) return;
        const confirmedIds = new Set(targetRows.map(row => row.id));
        const pending = pendingStoryboardImageRows((latest.metadata?.storyboard?.rows || []).filter(row => confirmedIds.has(row.id)), nodesRef.current, latest.metadata?.generationBatches || []);
        if (!pending.length) return message.info("所选分镜图已生成或正在生成");
        const targets = ensureScriptImageNodes(nodeId, pending.map(row => row.id));
        if (enqueueGenerationBatch(nodeId, "storyboard_image", targets.map((target) => ({ rowId: target.row.id, nodeId: target.node.id })), { concurrency: 1 })) message.success("分镜图已加入队列，将按镜头顺序逐张生成");
    }, [connectionsRef, effectiveConfig, enqueueGenerationBatch, ensureScriptImageNodes, confirmGenerationSubmission, isAiConfigReady, message, nodesRef, domainProjectId, projectDefaults.data]);

    // MUJIANG:BEGIN
    const createScriptVideoNodes = useCallback(async (nodeId: string, silent = false, rowIds?: string[]) => {
        const source = nodesRef.current.find(n => n.id === nodeId);
        if (!source) return;
        const prepared = new Map<string,{prompt:string; inputs:ReturnType<typeof t8RowInput>}>();
        try {
            await Promise.all((source.metadata?.storyboard?.rows || []).filter(row => !rowIds?.length || rowIds.includes(row.id)).map(async row => {
                const video = nodesRef.current.find(n => n.id === row.videoNodeId);
                const settings = storyboardVideoSettings(effectiveConfig,video,row,{script:source,nodes:nodesRef.current});
                if (workflowIdFromPluginModel(settings.model) !== H3_ALLROUND_WORKFLOW_ID) return;
                if (domainProjectId && !projectDefaults.data) throw new Error("尚未读取项目画风，请稍后重试");
                const inputs = t8RowInput(row,source,nodesRef.current,connectionsRef.current,projectDefaults.data?.project,
                    {firstFrameId:settings.videoStartFrameNodeId,aspectRatio:video?.metadata?.size,seconds:Number(settings.seconds)});
                prepared.set(row.id,{prompt:(await compiledT8Row(inputs.input)).prompt,inputs});
            }));
            const latest = nodesRef.current.find(n=>n.id===nodeId);
            for (const [id,previous] of prepared) {
                const row = latest?.metadata?.storyboard?.rows.find(item=>item.id===id);
                if (!latest || !row) throw new Error("分镜已删除，请检查后重新提交");
                const video = nodesRef.current.find(n=>n.id===row.videoNodeId);
                const settings = storyboardVideoSettings(effectiveConfig,video,row,{script:latest,nodes:nodesRef.current});
                const current = t8RowInput(row,latest,nodesRef.current,connectionsRef.current,projectDefaults.data?.project,
                    {firstFrameId:settings.videoStartFrameNodeId,aspectRatio:video?.metadata?.size,seconds:Number(settings.seconds)});
                if (workflowIdFromPluginModel(settings.model)!==H3_ALLROUND_WORKFLOW_ID || JSON.stringify(current)!==JSON.stringify(previous.inputs))
                    throw new Error("分镜在编译期间已更新，请检查后重新提交");
            }
        } catch (error) { message.warning((error as Error).message); return; }
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const allRows = scriptNode?.metadata?.storyboard?.rows || [];
        const rows = rowIds?.length ? allRows.filter((row) => rowIds.includes(row.id)) : allRows;
        if (!scriptNode || !rows.length) return;
        const videoSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
        const startLeft = scriptNode.position.x + scriptNode.width + 120;
        const nextNodes = [...nodesRef.current];
        let nextConnections = [...connectionsRef.current];
        const videoNodeByRowId = new Map<string, string>();
        let createdCount = 0;
        rows.forEach((row, index) => {
            const compiled = prepared.get(row.id);
            const prompt = compiled?.prompt ?? (row.videoMotionPrompt || row.plotDescription).trim();
            const existingIndex = row.videoNodeId ? nextNodes.findIndex((node) => node.id === row.videoNodeId && node.type === CanvasNodeType.Video) : -1;
            const existing = existingIndex >= 0 ? nextNodes[existingIndex] : undefined;
            const settings = storyboardVideoNodePatch(existing, row, { script: scriptNode, nodes: nextNodes });
            const pictures = compiled ? [...new Set([...(settings.videoStartFrameNodeId ? [settings.videoStartFrameNodeId] : []), ...compiled.inputs.referenceIds])] : undefined;
            const t8Metadata = compiled ? {
                t8StoryboardPrompt:prompt, promptTemplateOperation:undefined, promptTemplateVariables:undefined,
                providerOptions:{...existing?.metadata?.providerOptions,"mujiang-comfyui":{...existing?.metadata?.providerOptions?.["mujiang-comfyui"],cameraPill:row.cameraPill || undefined,pictureNodeIds:pictures,firstPanelNodeIds:compiled.inputs.firstPanelNodeIds}},
            } : {t8StoryboardPrompt:undefined, ...storyboardPromptTemplateMetadata(row,"video")};
            const referenceIds = pictures ?? storyboardRowReferenceNodeIds(scriptNode, { ...row, imageNodeId: settings.videoStartFrameNodeId }, nextNodes, nextConnections, Boolean(settings.videoStartFrameNodeId), existing?.id, CanvasNodeType.Video);
            const composerContent = storyboardComposerContent(prompt, referenceIds, nextNodes);
            if (existingIndex >= 0) {
                const existing = nextNodes[existingIndex];
                const existingMetadata = existing.metadata?.content ? existing.metadata : resetGenerationTaskMetadata(existing.metadata);
                nextNodes[existingIndex] = { ...existing, metadata: { ...existingMetadata, prompt, composerContent, ...settings, ...t8Metadata, shotIndex: row.shotNumber, workflowKind: "shot", workflowTitle: `镜头 ${row.shotNumber} 视频`, generationMode: "video" } };
                nextConnections = reconcileStoryboardTargetConnections(nextConnections, scriptNode, row, existing.id, referenceIds);
                videoNodeByRowId.set(row.id, existing.id);
                return;
            }
            const videoNode = createCanvasNode(CanvasNodeType.Video, { x: startLeft + videoSpec.width / 2, y: scriptNode.position.y + index * (videoSpec.height + 36) + videoSpec.height / 2 }, { prompt, composerContent, ...settings, ...t8Metadata, workflowKind: "shot", workflowTitle: `镜头 ${row.shotNumber} 视频`, shotIndex: row.shotNumber, generationMode: "video", status: NODE_STATUS_IDLE });
            videoNode.title = `镜头 ${row.shotNumber} · 视频`;
            videoNode.position = findAvailableGenerationGroupPosition(nextNodes, videoNode.position, videoNode);
            nextNodes.push(videoNode);
            nextConnections = reconcileStoryboardTargetConnections(nextConnections, scriptNode, row, videoNode.id, referenceIds);
            videoNodeByRowId.set(row.id, videoNode.id);
            createdCount += 1;
        });
        const scriptIndex = nextNodes.findIndex((node) => node.id === scriptNode.id);
        nextNodes[scriptIndex] = {
            ...scriptNode,
            metadata: {
                ...scriptNode.metadata,
                storyboard: {
                    rows: allRows.map((row) => ({ ...row, videoNodeId: videoNodeByRowId.get(row.id) || row.videoNodeId })),
                    visibleColumns: scriptNode.metadata?.storyboard?.visibleColumns || ["shotNumber", "durationSeconds", "videoMotionPrompt", "dialogue", "assets"],
                    referenceNodeIds: scriptNode.metadata?.storyboard?.referenceNodeIds || [],
                },
            },
        };
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        if (!silent) message.success(createdCount ? `已创建 ${createdCount} 个视频节点` : "已同步现有视频节点的提示词");
        return Array.from(videoNodeByRowId, ([rowId, nodeId]) => ({ rowId, nodeId }));
    }, [connectionsRef, effectiveConfig, message, nodesRef, setConnections, setNodes,domainProjectId,projectDefaults.data]);
    // MUJIANG:END


    // MUJIANG:BEGIN
    const generateScriptVideos = useCallback(async (nodeId: string, rowIds?: string[]) => {
        const nodes = nodesRef.current;
        const script = nodes.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        if (!script) return;
        const selected = rowIds && new Set(rowIds);
        const active = activeGenerationBatchNodeIds(script, "storyboard_video");
        const targets = (script.metadata?.storyboard?.rows || []).flatMap((row) => {
            if (selected && !selected.has(row.id)) return [];
            const video = nodes.find((node) => node.id === row.videoNodeId && node.type === CanvasNodeType.Video);
            if (video && (video.metadata?.content || active.has(video.id))) return [];
            const settings = storyboardVideoSettings(effectiveConfig,video,row,{script,nodes});
            const hasCuts = row.subShots?.length && workflowIdFromPluginModel(settings.model) === H3_ALLROUND_WORKFLOW_ID;
            return hasCuts || (row.videoMotionPrompt || row.plotDescription).trim() ? [{row,settings}] : [];
        });
        if (!targets.length) return message.info("没有可提交的视频镜头，请检查提示词和生成状态");
        const missingFrame = targets.some(({ settings }) => settings.videoStartFrameNodeId &&
            !nodes.some((node) => node.id === settings.videoStartFrameNodeId && node.type === CanvasNodeType.Image && node.metadata?.content));
        if (missingFrame) return message.warning("请先生成并检查所选镜头已绑定的首帧");
        const models = [...new Set(targets.map(({ settings }) => settings.model))];
        if (models.some((model) => !isAiConfigReady(effectiveConfig, model))) {
            navigateToSettings({ continueCreation: true });
            return;
        }
        const costs = targets.flatMap(({ row, settings }) => storyboardCostTargets(effectiveConfig,
            settings.videoStartFrameNodeId ? "image_to_video" : "text_to_video", script,
            [{ ...row, imageNodeId: settings.videoStartFrameNodeId, durationSeconds: Number(settings.seconds) }],
            nodes, connectionsRef.current, settings.model));
        if (!await confirmGenerationSubmission(targets.length, models, "视频生成", costs)) return;
        if (nodesRef.current.find((item) => item.id === nodeId) !== script || targets.some(({ row }) => row.videoNodeId &&
            nodesRef.current.find((item) => item.id === row.videoNodeId) !== nodes.find((item) => item.id === row.videoNodeId))) {
            return message.info("所选分镜已更新，请重新确认生成");
        }
        const batch = await createScriptVideoNodes(nodeId, true, targets.map(({ row }) => row.id));
        if (!batch?.length) return;
        pageUi.getState().setSelectedNodeIds(new Set(batch.map(({ nodeId }) => nodeId)));
        if (enqueueGenerationBatch(nodeId, "storyboard_video", batch)) message.success("镜头视频已加入生成队列");
    }, [connectionsRef, confirmGenerationSubmission, createScriptVideoNodes, effectiveConfig, enqueueGenerationBatch, isAiConfigReady, message, nodesRef, pageUi]);
    // MUJIANG:END

    const reviewRowAnchor = async (scriptId:string,rowId:string,firstInSequence=false) => {
        const rows=nodesRef.current.find(n=>n.id===scriptId)?.metadata?.storyboard?.rows ?? [];
        const index=rows.findIndex(r=>r.id===rowId);
        if(index<0)throw new Error("找不到分镜");
        const {reviewAnchor}=await import("@/mujiang/storyboard/anchor-review");
        return reviewAnchor(projectId,rows[index],firstInSequence ? undefined : rows[index-1],nodesRef.current);
    };
    const prepareRowAnchor = async (scriptId:string,rowId:string,firstInSequence=false) => {
        const all=nodesRef.current;
        const script=all.find(n=>n.id===scriptId);
        const rows=script?.metadata?.storyboard?.rows ?? [];
        const i=rows.findIndex(r=>r.id===rowId);
        if(!script || i<0)throw new Error("找不到分镜");
        const row=rows[i],prev=firstInSequence ? undefined : rows[i-1];
        const {anchorPrompt,anchorSources,boundaryStill}=await import("@/mujiang/storyboard/anchor-review");
        const {editId}=await import("@/mujiang/comfyui/image-workflows");
        const {pluginModelId}=await import("@/mujiang/comfyui/contract");
        const {characters,scenes,interior}=anchorSources(row,prev,all);
        const start=await boundaryStill(projectId,row,prev,all);
        if(!start.node)throw new Error("请先为本镜提供起点图或前镜视频");
        const refs=[...new Set([start.node.id,...characters.map(n=>n.id),...scenes.map(n=>n.id),...interior.map(n=>n.id)])];
        if(refs.length>6)throw new Error("锚点编辑最多支持六张图，请精简本镜参考");
        const prompt=anchorPrompt(row);
        const anchor=createCanvasNode(CanvasNodeType.Image,{x:script.position.x+script.width+96,y:Math.max(...all.map(n=>n.position.y+n.height))+48},
          {generationMode:"image",generationType:"edit",model:pluginModelId(editId),size:"2560x1440",prompt,composerContent:prompt});
        anchor.title="镜"+row.shotNumber+"_结尾锚点";
        const current=nodesRef.current;
        const latest=current.find(n=>n.id===scriptId);
        if(latest!==script)throw new Error("分镜已更新，请重新准备锚点");
        const updated={...script,metadata:{...script.metadata,storyboard:{...script.metadata!.storyboard!,rows:rows.map(r=>r.id===rowId?{...r,endAnchorNodeId:anchor.id}:r)}}};
        const next=[...current.map(n=>n.id===scriptId?updated:n),...(start.derived?[start.node]:[]),anchor];
        const edges=[...connectionsRef.current,...refs.map(id=>({id:nanoid(),fromNodeId:id,toNodeId:anchor.id}))];
        nodesRef.current=next;connectionsRef.current=edges;setNodes(next);setConnections(edges);
        message.success("锚点草稿已连好参考图，检查后可在图片节点点生成");
    };
    const generateContinuousShots = useCallback(async (nodeId: string, rowIds: string[], frames: number[], cuts: string[]) => {
        const script = nodesRef.current.find(node => node.id === nodeId);
        const rows = script?.metadata?.storyboard?.rows;
        if (!script || !rows) throw new Error("分镜表已关闭，请重新打开后提交");
        const groups = groupsAtCuts(rows, rowIds, cuts);
        if (frames.length !== rowIds.length) throw new Error("每个分镜都需要选择帧数");
        if (hasIncompleteContinuityRun(script.metadata?.generationBatches || [], nodesRef.current, groups.flat().map(row => row.id))) {
            throw new Error("这组分镜已有失败批次，请在分镜表的生成队列点击重试失败项。已完成的批次会保留。");
        }
        const active = activeGenerationBatchNodeIds(script, "storyboard_video");
        if (nodesRef.current.some(node => active.has(node.id) && node.metadata?.continuityJob?.timeline.shots.some(shot => rowIds.includes(shot.id)))) throw new Error("所选分镜已有连续段正在生成");
        const readyImages = new Set(nodesRef.current.filter(node => node.type === CanvasNodeType.Image &&
            (node.metadata?.content || node.metadata?.storageKey)).map(node => node.id));
        let offset = 0;
        const occupied = [...nodesRef.current];
        const prepared = [];
        for (const [batchIndex, ordered] of groups.entries()) {
            const first = ordered[0]!;
            const groupFrames = frames.slice(offset, offset + ordered.length);
            offset += ordered.length;
            if (first.imageNodeId && !readyImages.has(first.imageNodeId)) throw new Error("首镜绑定的首帧还未就绪，请先生成或解除绑定");
            if (domainProjectId && !projectDefaults.data) throw new Error("尚未读取项目画风，请稍后重试");
            for(const row of ordered.filter(r=>r.endAnchorNodeId)) {
                const warnings=await reviewRowAnchor(nodeId,row.id,row.id===first.id);
                if(warnings.length && !await modal.confirm({title:"镜"+row.shotNumber+" 锚点连续性",content:warnings.join(" "),okText:"按当前锚点继续",cancelText:"返回修改"}))throw new Error("已暂停连续段生成，可修改结尾锚点后重试");
            }
            const inputs = ordered.map((row,i)=>t8RowInput(row,script,nodesRef.current,connectionsRef.current,projectDefaults.data?.project,
                {useEndAnchor:true,firstFrameId:i===0 ? first.imageNodeId : undefined,continuing:i>0,aspectRatio:"16:9",seconds:groupFrames[i]/24}));
            const byShot = new Map(ordered.map((row,i) => [row.id,inputs[i].referenceIds]));
            const anchors = ordered.flatMap(row=>row.endAnchorNodeId ? [row.endAnchorNodeId] : []);
            if (anchors.some(id=>!readyImages.has(id))) throw new Error("结尾锚点图尚未就绪，请检查后再提交");
            const referenceIds = [...new Set([...(first.imageNodeId ? [first.imageNodeId] : []), ...Array.from(byShot.values()).flat(),...anchors])];
            if (!referenceIds.length) throw new Error("请为连续段绑定首帧或角色、场景参考图");
            if (referenceIds.length > 16 || ordered.some((row, i) => (byShot.get(row.id)?.length ?? 0) + (i === 0 && first.imageNodeId ? 1 : 0) > 9)) {
                throw new Error("连续段最多接入 16 张不同图片，每镜最多 9 张（含首帧）");
            }
            const timeline = continuityPlan(rows, ordered.map(row=>row.id), groupFrames, {firstFrameNodeId:first.imageNodeId, byShot});
            const prompts: Awaited<ReturnType<typeof compiledT8Row>>[] = [];
            for (const {input} of inputs) prompts.push(await compiledT8Row(input,prompts.at(-1)?.endLedger));
            timeline.shots.forEach((shot,i)=>{shot.prompt = prompts[i].prompt;});
            timeline.firstPanelNodeIds = [...new Set(inputs.flatMap(item=>item.firstPanelNodeIds))];
            const firstVideo = nodesRef.current.find(node => node.id === first.videoNodeId);
            const model = continuityModel(effectiveConfig, firstVideo?.metadata?.model);
            if (!model || !isAiConfigReady(effectiveConfig, model)) throw new Error("请先在本机生成启用一个 ComfyUI 视频工作流");
            const seconds = timeline.shots.at(-1)!.endFrame / 24;
            const prompt = timeline.shots.map(shot => shot.prompt).join("\n");
            const owner = createCanvasNode(CanvasNodeType.Video, {x:script.position.x+script.width+280+batchIndex*(NODE_DEFAULT_SIZE[CanvasNodeType.Video].width+96),y:script.position.y+120}, {
                model, seconds:String(seconds), size:"16:9", vquality:"720p", generateAudio:"true",
                prompt, composerContent:prompt, videoStartFrameNodeId:first.imageNodeId, videoEditOperation:first.imageNodeId ? "image_to_video" : "reference_to_video",
                workflowKind:"shot", generationMode:"video", status:NODE_STATUS_IDLE,
            });
            owner.position = findAvailableGenerationGroupPosition(occupied, owner.position, owner);
            occupied.push(owner);
            owner.title = (groups.length > 1 ? `第 ${batchIndex+1}/${groups.length} 批 · ` : "") + `连续段 · 镜头 ${first.shotNumber}–${timeline.shots.at(-1)!.shotNumber}`;
            owner.metadata = {...owner.metadata, continuityJob:{scriptId:nodeId, storyboardInputs:captureRows(script,ordered,nodesRef.current,connectionsRef.current), timeline,outputIds:timeline.shots.map((_,i) => i ? nanoid() : owner.id)}};
            prepared.push({ owner, first, referenceIds, inputs, ordered, groupFrames });
        }
        const latest = nodesRef.current.find(node=>node.id===nodeId);
        const latestRows = latest?.metadata?.storyboard?.rows ?? [];
        if (!latest || JSON.stringify(groupsAtCuts(latestRows,rowIds,cuts).map(group=>group.map(row=>row.id))) !== JSON.stringify(groups.map(group=>group.map(row=>row.id))) ||
            prepared.some(({inputs, ordered, groupFrames})=>ordered.some((old,i)=>{
                const row=latestRows.find(item=>item.id===old.id)!;
                return JSON.stringify(t8RowInput(row,latest,nodesRef.current,connectionsRef.current,projectDefaults.data?.project,
                    {useEndAnchor:true,firstFrameId:i===0 ? row.imageNodeId : undefined,continuing:i>0,aspectRatio:"16:9",seconds:groupFrames[i]/24}))!==JSON.stringify(inputs[i]);
            }))) throw new Error("分镜在编译期间已更新，请检查后重新提交");
        const nowActive = activeGenerationBatchNodeIds(latest, "storyboard_video");
        if (nodesRef.current.some(node => nowActive.has(node.id) && node.metadata?.continuityJob?.timeline.shots.some(shot => rowIds.includes(shot.id)))) throw new Error("所选分镜已有连续段正在生成");
        const previous = nodesRef.current;
        const previousEdges = connectionsRef.current;
        const next = [...previous, ...prepared.map(group=>group.owner)];
        const edges = prepared.reduce((all, {owner,first,referenceIds}) =>
            reconcileStoryboardTargetConnections(all, script, first, owner.id, referenceIds), previousEdges);
        nodesRef.current = next;
        connectionsRef.current = edges;
        const targets = prepared.map(({owner,first})=>({rowId:first.id,nodeId:owner.id}));
        if (!enqueueGenerationBatch(nodeId,"storyboard_video",targets,{concurrency:1})) {
            nodesRef.current = previous;
            connectionsRef.current = previousEdges;
            throw new Error("生成队列未接受连续段，请检查正在运行的批次");
        }
        setConnections(edges);
        message.success(`已将 ${rowIds.length} 个分镜按 ${groups.length} 批加入队列`);
    }, [effectiveConfig, enqueueGenerationBatch, isAiConfigReady, message, modal, nodesRef, connectionsRef, setConnections, domainProjectId, projectDefaults.data, reviewRowAnchor]);

    const regenerateContinuousShot = useCallback((scriptId:string, edit:ShotRevision) => {
        const runner = makeRevisionNode(nodesRef.current, scriptId, edit, connectionsRef.current);
        const model = runner.metadata!.model;
        if (!model || continuityModel(effectiveConfig, model) !== model || !isAiConfigReady(effectiveConfig,model)) throw new Error("请启用原连续段所用的 ComfyUI 工作流");
        const next = [...nodesRef.current,runner];
        nodesRef.current = next;
        setNodes(next);
        if (!enqueueGenerationBatch(scriptId,"storyboard_video",[{rowId:edit.rowId,nodeId:runner.id}])) {
            nodesRef.current = nodesRef.current.filter(node => node.id !== runner.id);
            setNodes(nodesRef.current);
            throw new Error("重生成任务未能加入队列，请检查任务状态");
        }
        message.success("连续段重生成已加入队列");
    }, [effectiveConfig, enqueueGenerationBatch, isAiConfigReady, message, nodesRef, setNodes]);

    const createScriptActionBoards = useCallback(async (nodeId: string) => {
        const scriptNode = nodesRef.current.find((node) => node.id === nodeId && node.type === CanvasNodeType.Script);
        const rows = scriptNode?.metadata?.storyboard?.rows || [];
        if (!scriptNode || !rows.length) return;
        const imageModel = buildGenerationConfig(effectiveConfig, undefined, "image").model;
        if (!isAiConfigReady(effectiveConfig, imageModel)) {
            navigateToSettings({ continueCreation: true });
            return;
        }
        const actionBoardRows = rows.filter((row) => !nodesRef.current.some((node) => node.type === CanvasNodeType.Image && node.metadata?.workflowKind === "action_board" && node.metadata.shotIndex === row.shotNumber && Boolean(node.metadata.content)));
        if (!actionBoardRows.length) {
            message.info("动作拆分板已存在");
            return;
        }
        if (!await confirmGenerationSubmission(actionBoardRows.length, imageModel, "动作板生成", storyboardCostTargets(effectiveConfig, "action_board", scriptNode, actionBoardRows, nodesRef.current, connectionsRef.current))) return;
        const imageSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
        const startX = scriptNode.position.x + scriptNode.width + 120;
        const nextNodes = [...nodesRef.current];
        const nextConnections = [...connectionsRef.current];
        const targets: Array<{ row: StoryboardRow; node: CanvasNodeData; prompt: string }> = [];
        actionBoardRows.forEach((row, index) => {
            const prompt = [
                "生成一张电影动作拆分 12 宫格参考图，严格 3 列 4 行，12 个格子清晰分隔，保持同一角色、服装、场景和光线连续。",
                `镜头 ${row.shotNumber}：${row.plotDescription || row.videoMotionPrompt || "根据镜头剧情补全动作"}`,
                row.characters.length ? `角色：${row.characters.map((item) => item.characterName).join("、")}` : "",
                "按时间顺序展示动作起势、推进、转折、落点和结束姿态，不要添加文字、边框标题或额外画面。",
            ].filter(Boolean).join("\n");
            const existingIndex = nextNodes.findIndex((node) => node.type === CanvasNodeType.Image && node.metadata?.workflowKind === "action_board" && node.metadata.shotIndex === row.shotNumber);
            if (existingIndex >= 0 && nextNodes[existingIndex].metadata?.content) return;
            const imageNode = existingIndex >= 0
                ? { ...nextNodes[existingIndex], metadata: { ...resetGenerationTaskMetadata(nextNodes[existingIndex].metadata), prompt } }
                : createCanvasNode(CanvasNodeType.Image, { x: startX + imageSpec.width / 2, y: scriptNode.position.y + index * (imageSpec.height + 36) + imageSpec.height / 2 }, { prompt, workflowKind: "action_board", workflowTitle: `镜头 ${row.shotNumber} 动作板`, shotIndex: row.shotNumber, actionBoardRows: 4, actionBoardColumns: 3, status: NODE_STATUS_IDLE });
            imageNode.title = `镜头 ${row.shotNumber} · 动作板`;
            if (existingIndex >= 0) nextNodes[existingIndex] = imageNode;
            else {
                imageNode.position = findAvailableGenerationGroupPosition(nextNodes, imageNode.position, imageNode);
                nextNodes.push(imageNode);
                nextConnections.push({ id: nanoid(), fromNodeId: scriptNode.id, toNodeId: imageNode.id, fromHandleId: `row:${row.id}` });
            }
            targets.push({ row, node: imageNode, prompt });
        });
        nodesRef.current = nextNodes;
        connectionsRef.current = nextConnections;
        setNodes(nextNodes);
        setConnections(nextConnections);
        if (enqueueGenerationBatch(nodeId, "action_board", targets.map((target) => ({ rowId: target.row.id, nodeId: target.node.id })))) message.success("动作拆分板已加入生成队列");
    }, [connectionsRef, confirmGenerationSubmission, effectiveConfig, enqueueGenerationBatch, isAiConfigReady, message, nodesRef, setConnections, setNodes]);

    return {
        addScriptRow,
        // MUJIANG:BEGIN
        generateContinuousShots, regenerateContinuousShot, prepareRowAnchor, reviewRowAnchor,
        createAndGenerateScriptVideos: generateScriptVideos,
        // MUJIANG:END
        createScriptActionBoards,
        storyboardProjectDefaults: projectDefaults.data?.project,
        createScriptImageNodes,
        createScriptVideoNodes,
        generateScriptImages,
        generateScriptRows,
        generateScriptVideos,
        removeScriptRow,
        replaceScriptRows,
        updateScriptRow,
        updateScriptRows,
    };
}

function invalidateEditedPromptVariables(previous: StoryboardRow | undefined, next: StoryboardRow) {
    if (!previous) return next;
    return {
        ...next,
        imagePromptTemplateVariables: next.imageGenerationPrompt === previous.imageGenerationPrompt ? next.imagePromptTemplateVariables : undefined,
        videoPromptTemplateVariables: next.videoMotionPrompt === previous.videoMotionPrompt ? next.videoPromptTemplateVariables : undefined,
    };
}

function activeGenerationBatchNodeIds(node: CanvasNodeData, mode: CanvasGenerationBatchMode) {
    return new Set((node.metadata?.generationBatches || [])
        .filter((batch) => batch.mode === mode)
        .flatMap((batch) => batch.items
            .filter((item) => item.status === "waiting" || item.status === "submitting" || item.status === "queued" || item.status === "running")
            .map((item) => item.nodeId)));
}
