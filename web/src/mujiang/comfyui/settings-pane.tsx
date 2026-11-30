import { imageWorkflows } from "./image-workflows";
import { App, Button, Input, Popconfirm, Select, Upload } from "antd";
import { nanoid } from "nanoid";
import { useEffect, useRef, useState } from "react";

import { http } from "@/services/api/request";
import { Switch } from "@/components/ui/base/switch";
import { useConfigStore } from "@/stores/use-config-store";

import { ComfyUIVideoDefaults } from "./default-video-picker";
import { ComfyUIFieldMappingEditor } from "./field-mapping-editor";
import { createImportedWorkflow, editableWorkflowFields, readWorkflowJson, workflowNodeCount } from "./field-bindings";
import {
    capabilityFromUsageSlot,
    H3_ALLROUND_WORKFLOW_ID,
    COMFYUI_DEFAULT_BASE_URL,
    MVP_VIDEO_WORKFLOWS,
    pluginModelId,
    usageSlotLabel,
    WORKFLOW_USAGE_SLOT_OPTIONS,
    WORKFLOW_USAGE_SLOTS,
    type ComfyUISettings,
    type ComfyWorkflow,
    type WorkflowField,
    type WorkflowUsageSlot,
} from "./contract";
import { useComfyUISettingsStore } from "./settings-store";

function titleFromFileName(name: string) {
    const trimmed = name.replace(/\.json$/i, "").trim();
    return trimmed || "未命名工作流";
}

export function ComfyUISettingsPane() {
    const { message } = App.useApp();
    const settings = useComfyUISettingsStore((state) => state.settings);
    const ready = useComfyUISettingsStore((state) => state.ready);
    const defaultImage = useConfigStore(state => state.config.imageModel);
    const saving = useComfyUISettingsStore((state) => state.saving);
    const error = useComfyUISettingsStore((state) => state.error);
    const [importSlot, setImportSlot] = useState<WorkflowUsageSlot>("video_i2v");
    const [selectedId, setSelectedId] = useState("");
    const [baseUrl, setBaseUrl] = useState(COMFYUI_DEFAULT_BASE_URL);
    const chainRef = useRef(Promise.resolve());

    useEffect(() => {
        useComfyUISettingsStore.getState().hydrate();
        return useConfigStore.subscribe(() => {
            if (!useComfyUISettingsStore.getState().ready) useComfyUISettingsStore.getState().hydrate();
        });
    }, []);

    useEffect(() => {
        setBaseUrl(settings.baseUrl);
    }, [settings.baseUrl]);

    const persist = (recipe: (current: ComfyUISettings) => ComfyUISettings, success: string, defaultVideoWorkflowId?: string, defaultImageModel?: string) => {
        const run = chainRef.current.catch(() => undefined).then(async () => {
            const current = useComfyUISettingsStore.getState().settings;
            const next = recipe(current);
            if (next === current) return;
            try {
                await useComfyUISettingsStore.getState().save(next, defaultVideoWorkflowId, defaultImageModel);
                message.success({ content: success, key: "comfyui-settings" });
            } catch (err) {
                message.error(err instanceof Error && err.message ? err.message : "保存失败");
            }
        });
        chainRef.current = run;
    };

    const importWorkflowFile = async (file: File, usageSlot: WorkflowUsageSlot, asDefault: boolean) => {
        let graph: Record<string, unknown>;
        try {
            graph = readWorkflowJson(await file.text());
        } catch (err) {
            message.error(err instanceof Error && err.message ? err.message : "工作流 JSON 无法解析。");
            return;
        }
        const title = titleFromFileName(file.name);
        const taken = new Set(useComfyUISettingsStore.getState().settings.workflows.map((item) => item.workflowId));
        const workflowId = taken.has(title) ? `${title}-${nanoid(6)}` : title;
        const workflow = createImportedWorkflow(graph, { workflowId, title, usageSlot });
        setSelectedId(workflow.workflowId);
        persist((current) => {
            const defaultWorkflows = { ...current.defaultWorkflows };
            if (asDefault) defaultWorkflows[usageSlot] = workflow.workflowId;
            return { ...current, workflows: [...current.workflows, workflow], defaultWorkflows };
        }, asDefault ? `已导入并设为${usageSlotLabel(usageSlot)}默认` : "已导入工作流");
    };

    const enableAllround = async () => {
        try {
            const { data } = await http.raw<Record<string, unknown>>({
                url: "/plugins/mujiang-comfyui/files/workflows/h3-allround-t8.api.json", method: "GET",
            });
            const id = H3_ALLROUND_WORKFLOW_ID;
            const workflow: ComfyWorkflow = { kind: "workflow", workflowId: id, title: id, capability: "video", usageSlot: "video_i2v" };
            if (!workflowNodeCount({ ...workflow, workflowJson: data })) throw new Error("全能 H3 工作流文件没有可用节点");
            persist((current) => current.workflows.some(item => item.workflowId === id) ? current
                : { ...current, workflows: [...current.workflows, workflow] }, "已添加全能 H3 工作流");
            setSelectedId(id);
        } catch (err) {
            message.error(err instanceof Error ? err.message : "读取全能 H3 工作流失败");
        }
    };

    const onSelectWorkflow = (workflowId: string) => {
        persist((current) => {
            const workflow = current.workflows.find((item) => item.workflowId === workflowId);
            if (!workflow) return current;
            const defaultWorkflows = { ...current.defaultWorkflows };
            if (workflow.usageSlot) defaultWorkflows[workflow.usageSlot] = workflowId;
            return { ...current, defaultWorkflows, workflowId, capability: workflow.capability || capabilityFromUsageSlot(workflow.usageSlot) };
        }, "已更新默认工作流", workflowId);
    };

    if (!ready) {
        return (
            <section className="settings-section">
                <p className="text-sm">正在读取本机 ComfyUI 设置…</p>
            </section>
        );
    }

    const selected = settings.workflows.find((item) => item.workflowId === selectedId);

    return (
        <div className="settings-section space-y-6">
            <div className="settings-pane-header">
                <div className="min-w-0">
                    <h2>本机 ComfyUI</h2>
                    <p className="text-xs text-foreground/55">文本模型仍在「个人渠道」；这里只管理本机 ComfyUI 工作流。画布模型 ID 是 mujiang-comfyui::工作流ID。</p>
                </div>
            </div>
            {saving ? <p className="text-xs text-foreground/55">正在保存…</p> : null}
            {error ? <p className="text-xs text-foreground/55">{error}</p> : null}
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="text-sm">启用本机 ComfyUI</div>
                    <div className="text-xs text-foreground/55">关闭后不再把这些工作流放进模型列表。</div>
                </div>
                <Switch checked={settings.enabled} aria-label="启用本机 ComfyUI" onChange={(checked) => persist((current) => ({ ...current, enabled: checked }), checked ? "已开启本机 ComfyUI" : "已关闭本机 ComfyUI")} />
            </div>
            <label className="block space-y-2">
                <span className="text-sm">服务地址</span>
                <Input
                    value={baseUrl}
                    aria-label="ComfyUI 服务地址"
                    placeholder={COMFYUI_DEFAULT_BASE_URL}
                    onChange={(event) => setBaseUrl(event.target.value)}
                    onBlur={() => {
                        const next = baseUrl.trim() || COMFYUI_DEFAULT_BASE_URL;
                        setBaseUrl(next);
                        if (next === useComfyUISettingsStore.getState().settings.baseUrl) return;
                        persist((current) => ({ ...current, baseUrl: next }), "已保存服务地址");
                    }}
                />
            </label>
            <section className="space-y-3">
                <h3 className="text-sm">导入工作流</h3>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="w-44">
                        <Select
                            className="w-full"
                            aria-label="导入工作流的用途"
                            value={importSlot}
                            options={MVP_VIDEO_WORKFLOWS.map((item) => ({ value: item.usageSlot, label: usageSlotLabel(item.usageSlot) }))}
                            onChange={(value) => setImportSlot(value)}
                        />
                    </div>
                    <Upload
                        accept=".json,application/json"
                        maxCount={1}
                        showUploadList={false}
                        beforeUpload={(file) => {
                            void importWorkflowFile(file, importSlot, false);
                            return Upload.LIST_IGNORE;
                        }}
                    >
                        <Button>导入工作流</Button>
                    </Upload>
                    {imageWorkflows.some(w => !settings.workflows.some(item => item.workflowId === w.workflowId)) &&
                        <Button disabled={saving} onClick={() => persist(current => ({
                            ...current, workflows: [...current.workflows, ...imageWorkflows.filter(w => !current.workflows.some(item => item.workflowId === w.workflowId))],
                        }), "已添加本地生图工作流")}>添加本地生图工作流</Button>}
                    {!settings.workflows.some(item => item.workflowId === H3_ALLROUND_WORKFLOW_ID) &&
                        <Button disabled={saving} onClick={() => void enableAllround()}>添加全能 H3 · T8</Button>}
                </div>
                <p className="text-xs text-foreground/55">请选择 ComfyUI 的 Save (API Format) JSON，不要选编辑器格式。</p>
            </section>
            <section className="space-y-2">
                <h3 className="text-sm">已导入的工作流</h3>
                {settings.workflows.length === 0 ? <p className="text-xs text-foreground/55">还没有工作流。</p> : null}
                {settings.workflows.map((workflow) => {
                    const slot = workflow.usageSlot;
                    const isDefault = Boolean(slot && settings.defaultWorkflows[slot] === workflow.workflowId);
                    return (
                        <div key={workflow.workflowId} className="settings-section flex flex-wrap items-center justify-between gap-2">
                            <button type="button" className="min-w-0 flex-1 text-left" aria-pressed={selected?.workflowId === workflow.workflowId} onClick={() => setSelectedId(workflow.workflowId)}>
                                <div className="truncate text-sm">{workflow.title || workflow.workflowId}</div>
                                <div className="truncate text-xs text-foreground/55">{usageSlotLabel(slot) || "未指定用途"} · {(workflow.workflowId === H3_ALLROUND_WORKFLOW_ID || imageWorkflows.some(w => w.workflowId === workflow.workflowId)) ? "内置工作流" : `${workflowNodeCount(workflow)} 个节点`} · {pluginModelId(workflow.workflowId)}</div>
                            </button>
                            <Button type="text" disabled={!slot || isDefault} onClick={() => slot && persist((current) => ({ ...current, defaultWorkflows: { ...current.defaultWorkflows, [slot]: workflow.workflowId } }), "已设为默认")}>{isDefault ? "当前默认" : "设为默认"}</Button>
                            <Popconfirm title="删除这个工作流？" description="删除后需要重新导入才能再用。" okText="删除" cancelText="取消" okButtonProps={{ danger: true }} onConfirm={() => {
                                if (selectedId === workflow.workflowId) setSelectedId("");
                                persist((current) => {
                                    const defaultWorkflows = { ...current.defaultWorkflows };
                                    for (const key of WORKFLOW_USAGE_SLOTS) {
                                        if (defaultWorkflows[key] === workflow.workflowId) delete defaultWorkflows[key];
                                    }
                                    return {
                                        ...current,
                                        workflows: current.workflows.filter((item) => item.workflowId !== workflow.workflowId),
                                        defaultWorkflows,
                                        workflowId: current.workflowId === workflow.workflowId ? "" : current.workflowId,
                                    };
                                }, "已删除工作流");
                            }}>
                                <Button type="text" danger>删除</Button>
                            </Popconfirm>
                        </div>
                    );
                })}
            </section>
            <section className="space-y-3">
                <h3 className="text-sm">默认工作流</h3>
                {settings.workflows.some(w => w.capability === "image") && <label className="block space-y-1">
                    <span className="block text-xs text-foreground/55">默认生图模型</span>
                    <Select aria-label="默认生图模型" className="w-full" disabled={!settings.enabled}
                        value={settings.workflows.some(w => w.capability === "image" && pluginModelId(w.workflowId) === defaultImage) ? defaultImage : undefined}
                        placeholder="选择本地生图工作流"
                        options={settings.workflows.filter(w => w.capability === "image").map(w => ({value: pluginModelId(w.workflowId), label: w.title || w.workflowId}))}
                        onChange={model => persist(current => current, "已保存默认生图模型", undefined, model)} />
                </label>}
                <ComfyUIVideoDefaults settings={settings} onSelectWorkflow={onSelectWorkflow}
                    onQualityMode={(qualityMode) => persist(current => ({
                        ...current, workflows: current.workflows.map(item => item.workflowId === H3_ALLROUND_WORKFLOW_ID ? { ...item, qualityMode } : item),
                    }), "已更新全能 H3 档位")} />
                <div className="grid gap-3 md:grid-cols-2">
                    {MVP_VIDEO_WORKFLOWS.map((slot) => {
                        const option = WORKFLOW_USAGE_SLOT_OPTIONS.find((item) => item.value === slot.usageSlot);
                        const currentId = settings.defaultWorkflows[slot.usageSlot];
                        const current = settings.workflows.find((item) => item.workflowId === currentId);
                        return (
                            <div key={slot.usageSlot} className="settings-section space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <div className="text-sm">{option?.label}</div>
                                        <div className="text-xs text-foreground/55">{slot.workflowId}</div>
                                    </div>
                                    <Upload
                                        accept=".json,application/json"
                                        maxCount={1}
                                        showUploadList={false}
                                        beforeUpload={(file) => {
                                            void importWorkflowFile(file, slot.usageSlot, true);
                                            return Upload.LIST_IGNORE;
                                        }}
                                    >
                                        <Button size="small">上传 JSON</Button>
                                    </Upload>
                                </div>
                                <div className="truncate text-xs text-foreground/55">当前默认：{current?.title || "未设置"}</div>
                            </div>
                        );
                    })}
                </div>
            </section>
            <section className="space-y-3">
                <h3 className="text-sm">字段映射{selected ? ` · ${selected.title || selected.workflowId}` : ""}</h3>
                {imageWorkflows.some(w => w.workflowId === selected?.workflowId) ? (
                    <p className="text-xs text-foreground/70">提示词、参考图和画幅随图片节点提交；专属参数可在「本机生图设置」调整。</p>
                ) : selected?.workflowId === H3_ALLROUND_WORKFLOW_ID ? (
                    <p className="text-xs text-foreground/70">首张图片用作首帧，其余图片用作角色参考（最多 8 张）。提示词、帧数、画幅和声音随视频节点设置提交。</p>
                ) : selected ? (
                    <ComfyUIFieldMappingEditor
                        fields={editableWorkflowFields(selected)}
                        disabled={saving}
                        onPatch={(nodeId, fieldName, patch) => persist((current) => ({
                            ...current,
                            workflows: current.workflows.map((workflow) => workflow.workflowId === selected.workflowId ? patchWorkflowField(workflow, nodeId, fieldName, patch) : workflow),
                        }), "已保存字段映射")}
                    />
                ) : <p className="text-xs text-foreground/55">先在列表里选择一个工作流。</p>}
            </section>
        </div>
    );
}

function patchWorkflowField(workflow: ComfyWorkflow, nodeId: string, fieldName: string, patch: Partial<Pick<WorkflowField, "source" | "enabled" | "required">>): ComfyWorkflow {
    const fields = (Array.isArray(workflow.fields) ? workflow.fields : editableWorkflowFields(workflow)).map((field) => (
        field.nodeId === nodeId && field.fieldName === fieldName ? { ...field, ...patch, sourceAutomatic: false } : field
    ));
    return { ...workflow, fields };
}
