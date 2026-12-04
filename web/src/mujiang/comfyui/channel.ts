import { imageSizes, editId, isLocalImageId } from "./image-workflows";
// comfyUI 不在 AiConfig 类型上，靠对象展开留给工作区模型配置。后端读 config.comfyUI。
import presets from "../../../../plugins/mujiang-comfyui/presets.json";
import { defaultModelCapabilityConfig, type ModelCapabilityConfig } from "@/lib/model-capabilities";
import { createModelChannel, type AiConfig, type ModelChannel } from "@/stores/use-config-store";

import {
    capabilityFromUsageSlot,
    H3_ALLROUND_WORKFLOW_ID,
    DEFAULT_H3_QUALITY_MODE,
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

type ModelProfile = NonNullable<ModelChannel["modelProfiles"]>[number];

function capabilityConfigFor(workflow: ComfyWorkflow, previous?: ModelProfile): ModelCapabilityConfig {
    const capability = workflowCapability(workflow);
    const config = defaultModelCapabilityConfig(COMFYUI_PLUGIN_INTERFACE, workflow.workflowId);
    if (capability === "image" && config.image && isLocalImageId(workflow.workflowId)) {
        const sizes = imageSizes(workflow.workflowId);
        return { ...config, image: { ...config.image,
            references: { ...config.image.references, maxImages: workflow.workflowId === editId ? 6 : 0, maskSupported: false },
            size: { parameter: "size", values: sizes, default: sizes[0], allowCustom: false },
            quality: { supported: false, values: [], default: "auto" }, transparentBackground: { supported: false, default: false },
            maxOutputs: 1, fixedOutputs: 1,
        } };
    }
    if (capability !== "video" || !config.video) return config;
    if (previous?.capabilitySource === "user" && previous.capabilityConfig?.video) {
        const video = previous.capabilityConfig.video;
        return { ...previous.capabilityConfig, video: { ...video, generateAudio: video.generateAudio ?? presets.videoCapability.generateAudio } };
    }
    const references = presets.workflows.find(item => item.id === workflow.workflowId)?.references;
    const savedAudio = previous?.capabilityConfig?.video?.generateAudio;
    return {
        ...config,
        video: {
            ...config.video,
            ...presets.videoCapability,
            ...(workflow.workflowId === H3_ALLROUND_WORKFLOW_ID ? { resolutions: ["720p"], defaultResolution: "720p" } : {}),
            generateAudio: savedAudio?.supported && !savedAudio.default ? savedAudio : presets.videoCapability.generateAudio,
            duration: { ...presets.videoCapability.duration, selection: "range" },
            ...(references ? { operationReferences: { ...config.video.operationReferences, image_to_video: { ...config.video.operationReferences?.image_to_video, maxAudios: references.maxAudios } } } : {}),
            references: {
                ...config.video.references,
                maxImages: workflow.workflowId === H3_ALLROUND_WORKFLOW_ID ? 9 : enabledSourceCount(workflow, "referenceImage"),
                maxVideos: enabledSourceCount(workflow, "referenceVideo"),
                maxAudios: enabledSourceCount(workflow, "referenceAudio"),
                ...references,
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
        modelProfiles: settings.workflows.map((workflow) => {
            const previous = existing?.modelProfiles?.find((item) => item.model === workflow.workflowId);
            return {
                model: workflow.workflowId,
                displayName: workflow.title?.trim() || workflow.workflowId,
                capability: workflowCapability(workflow),
                protocol: COMFYUI_PLUGIN_INTERFACE,
                authType: "none",
                ...(workflow.workflowId === H3_ALLROUND_WORKFLOW_ID ? {
                    defaultOptions: { ...previous?.defaultOptions, qualityMode: workflow.qualityMode ?? DEFAULT_H3_QUALITY_MODE },
                } : {}),
                capabilitySource: previous?.capabilitySource,
                capabilityConfig: capabilityConfigFor(workflow, previous),
            };
        }),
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
