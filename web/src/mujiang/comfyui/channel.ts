// comfyUI 不在 AiConfig 类型上，靠对象展开留给工作区模型配置。后端读 config.comfyUI。
import presets from "../../../../plugins/mujiang-comfyui/presets.json";
import { defaultModelCapabilityConfig, type ModelCapabilityConfig } from "@/lib/model-capabilities";
import { createModelChannel, type AiConfig, type ModelChannel } from "@/stores/use-config-store";

import {
    capabilityFromUsageSlot,
    COMFYUI_DEFAULT_BASE_URL,
    COMFYUI_PLUGIN_CHANNEL_ID,
    COMFYUI_PLUGIN_INTERFACE,
    pluginModelId,
    type ComfyCapability,
    type ComfyUISettings,
    type ComfyWorkflow,
} from "./contract";

function workflowCapability(workflow: ComfyWorkflow): ComfyCapability {
    if (workflow.usageSlot) return capabilityFromUsageSlot(workflow.usageSlot);
    if (workflow.capability === "video" || workflow.capability === "audio" || workflow.capability === "image") return workflow.capability;
    return "image";
}

function enabledSourceCount(workflow: ComfyWorkflow, source: string) {
    return (workflow.fields ?? []).filter((field) => field.enabled !== false && field.source === source).length;
}

function capabilityConfigFor(workflow: ComfyWorkflow): ModelCapabilityConfig {
    const capability = workflowCapability(workflow);
    const config = defaultModelCapabilityConfig(COMFYUI_PLUGIN_INTERFACE, workflow.workflowId);
    if (capability !== "video" || !config.video) return config;
    return {
        ...config,
        video: {
            ...config.video,
            duration: {
                selection: "range", continuous: true,
                min: presets.durations[0].seconds, max: presets.durations[presets.durations.length - 1].seconds,
                default: 8, step: 1 / presets.fps,
            },
            ratios: ["16:9", "9:16"],
            defaultRatio: "16:9",
            resolutions: presets.resolutions.map(({ id }) => id),
            defaultResolution: "720p",
            references: {
                ...config.video.references,
                maxImages: enabledSourceCount(workflow, "referenceImage"),
                maxVideos: enabledSourceCount(workflow, "referenceVideo"),
                maxAudios: enabledSourceCount(workflow, "referenceAudio"),
            },
        },
    };
}

function buildChannel(settings: ComfyUISettings, existing: ModelChannel | undefined): ModelChannel {
    return createModelChannel({
        id: COMFYUI_PLUGIN_CHANNEL_ID,
        name: "ComfyUI",
        baseUrl: settings.baseUrl.trim() || COMFYUI_DEFAULT_BASE_URL,
        apiKey: existing?.apiKey ?? "",
        secretKey: existing?.secretKey,
        headers: existing?.headers ?? [],
        sortOrder: existing?.sortOrder ?? 0,
        hasApiKey: existing?.hasApiKey,
        hasSecretKey: existing?.hasSecretKey,
        apiFormat: "openai",
        interfaceType: COMFYUI_PLUGIN_INTERFACE,
        ownerPluginId: COMFYUI_PLUGIN_CHANNEL_ID,
        enabled: true,
        scope: "user",
        models: settings.workflows.map((workflow) => workflow.workflowId),
        modelProfiles: settings.workflows.map((workflow) => ({
            model: workflow.workflowId,
            displayName: workflow.title?.trim() || workflow.workflowId,
            capability: workflowCapability(workflow),
            protocol: COMFYUI_PLUGIN_INTERFACE,
            authType: "none",
            capabilityConfig: capabilityConfigFor(workflow),
        })),
    });
}

export function applyComfyChannel(config: AiConfig, settings: ComfyUISettings, defaultVideoWorkflowId?: string): AiConfig {
    const next = { ...config, comfyUI: settings } as AiConfig & { comfyUI: ComfyUISettings };
    if (defaultVideoWorkflowId) next.videoModel = pluginModelId(defaultVideoWorkflowId);
    const channels = config.channels ?? [];
    if (!(settings.enabled && settings.workflows.length > 0)) {
        next.channels = channels.filter((item) => item.id !== COMFYUI_PLUGIN_CHANNEL_ID);
        return next;
    }
    const existing = channels.find((item) => item.id === COMFYUI_PLUGIN_CHANNEL_ID);
    const channel = buildChannel(settings, existing);
    next.channels = existing ? channels.map((item) => (item.id === existing.id ? channel : item)) : [...channels, channel];
    return next;
}
