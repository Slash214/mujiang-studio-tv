import { create } from "zustand";

import { getCanonicalModelConfig, hydrateModelConfig, mutateModelConfig, withoutModelConfigAutosave } from "@/services/model-config-repository";
import { normalizeConfigSnapshot, useConfigStore } from "@/stores/use-config-store";

import { applyComfyChannel } from "./channel";
import {
    capabilityFromUsageSlot,
    COMFYUI_DEFAULT_BASE_URL,
    emptyComfyUISettings,
    normalizeUsageSlot,
    readComfyUISettings,
    type ComfyUISettings,
    type ComfyWorkflow,
    type WorkflowUsageSlot,
} from "./contract";

type ComfyUISettingsState = {
    settings: ComfyUISettings;
    ready: boolean;
    saving: boolean;
    error: string;
    hydrate: () => void;
    save: (next: ComfyUISettings, defaultVideoWorkflowId?: string, defaultImageModel?: string) => Promise<void>;
};

function normalizeWorkflow(workflow: ComfyWorkflow): ComfyWorkflow | undefined {
    const workflowId = workflow.workflowId.trim();
    if (!workflowId) return undefined;
    const usageSlot = normalizeUsageSlot(workflow.usageSlot, workflow.capability || "image") || "image_t2i";
    return {
        ...workflow,
        kind: "workflow",
        workflowId,
        title: workflow.title?.trim() || workflowId,
        usageSlot,
        capability: capabilityFromUsageSlot(usageSlot),
    };
}

export function normalizeComfyUISettings(settings: ComfyUISettings): ComfyUISettings {
    const workflows: ComfyWorkflow[] = [];
    const seen = new Set<string>();
    for (const workflow of settings.workflows ?? []) {
        const next = normalizeWorkflow(workflow);
        if (!next || seen.has(next.workflowId)) continue;
        seen.add(next.workflowId);
        workflows.push(next);
    }
    const defaultWorkflows: Partial<Record<WorkflowUsageSlot, string>> = {};
    for (const [key, value] of Object.entries(settings.defaultWorkflows ?? {})) {
        const slot = normalizeUsageSlot(key);
        const id = typeof value === "string" ? value.trim() : "";
        if (slot && id && seen.has(id)) defaultWorkflows[slot] = id;
    }
    const capability = settings.capability === "video" || settings.capability === "audio" ? settings.capability : "image";
    return {
        enabled: settings.enabled === true,
        baseUrl: settings.baseUrl.trim() || COMFYUI_DEFAULT_BASE_URL,
        capability,
        workflowId: settings.workflowId.trim(),
        workflows,
        defaultWorkflows,
    };
}

function rawComfyUIAbsent(config: object | null | undefined) {
    return !config || !Object.prototype.hasOwnProperty.call(config, "comfyUI");
}

export const useComfyUISettingsStore = create<ComfyUISettingsState>((set, get) => ({
    settings: emptyComfyUISettings(),
    ready: false,
    saving: false,
    error: "",
    hydrate: () => {
        if (get().ready) return;
        // 模型配置还没从工作区读回来时，本地 AiConfig 往往没有 comfyUI。
        // 这时不能把空设置当成已加载，否则后面的保存会覆盖服务端工作流。
        const canonical = getCanonicalModelConfig();
        const source = canonical ?? useConfigStore.getState().config;
        const parsed = readComfyUISettings(source);
        if (canonical === null && parsed.workflows.length === 0 && rawComfyUIAbsent(source)) return;
        set({ settings: parsed, ready: true, error: "" });
    },
    save: async (next, defaultVideoWorkflowId, defaultImageModel) => {
        const normalized = normalizeComfyUISettings(next);
        set({ saving: true, error: "" });
        try {
            await mutateModelConfig((base) => ({
                config: { ...applyComfyChannel(base, normalized, defaultVideoWorkflowId), ...(defaultImageModel ? { imageModel: defaultImageModel } : {}) },
                result: undefined,
            }));
            // The server resolves the audio capability from the saved export graph.
            const saved = await hydrateModelConfig();
            if (!saved.supersededByLocalEdit) {
                const config = normalizeConfigSnapshot({ config: saved.config }).config;
                withoutModelConfigAutosave(() => useConfigStore.getState().replaceConfig(config));
            }
            set({ settings: normalized, saving: false, ready: true, error: "" });
        } catch (err) {
            const message = err instanceof Error && err.message ? err.message : "保存失败";
            set({ saving: false, error: message });
            throw err instanceof Error ? err : new Error(message);
        }
    },
}));
