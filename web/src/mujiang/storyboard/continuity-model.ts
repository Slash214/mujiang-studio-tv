import presets from "../../../../plugins/mujiang-comfyui/presets.json";
import type {AiConfig} from "@/stores/use-config-store";
import {defaultModelCapabilityConfig} from "@/lib/model-capabilities";
import {COMFYUI_PLUGIN_CHANNEL_ID, pluginModelId, readComfyUISettings, workflowIdFromPluginModel} from "@/mujiang/comfyui/contract";
import type {CanvasNodeMetadata} from "@/types/canvas";

export function continuityModel(config: AiConfig, preferred?: string): string {
    const settings = readComfyUISettings(config);
    const channel = config.channels.find(item => item.id === COMFYUI_PLUGIN_CHANNEL_ID && item.enabled && item.baseUrl.trim());
    if (!channel || !settings.enabled) return "";
    const installed = new Set(settings.workflows.filter(w => w.capability === "video" || w.usageSlot?.startsWith("video_")).map(w => w.workflowId));
    const available = channel.models.filter(id => installed.has(id) && channel.modelProfiles?.some(p => p.model === id && p.capability === "video"));
    for (const choice of [preferred,config.videoModel]) {
        const id = workflowIdFromPluginModel(choice);
        if (id && available.includes(id)) return pluginModelId(id);
    }
    return available.length ? pluginModelId(available[0]) : "";
}

// The selected model identifies the local plugin endpoint. The timeline's graph owns
// its operation, image slot and output settings even when that endpoint normally runs T2V.
export function continuityGenerationConfig(config: AiConfig, metadata: CanvasNodeMetadata): AiConfig {
    const model = continuityModel(config, metadata.model);
    const workflowId = workflowIdFromPluginModel(model);
    const channel = config.channels.find(item => item.id === COMFYUI_PLUGIN_CHANNEL_ID);
    if (!workflowId || !channel) return {...config, model:"", videoModel:"", channels:[]};
    const profile = channel.modelProfiles!.find(p => p.model === workflowId)!;
    const capability = defaultModelCapabilityConfig(COMFYUI_PLUGIN_CHANNEL_ID, workflowId);
    const video = capability.video!;
    const timeline = metadata.continuityJob!.timeline;
    const frames = timeline.shots.reduce((sum,shot) => sum + shot.frames, 0);
    return {...config, model, videoModel:model, size:"16:9", vquality:"720p", videoSeconds:String(frames/timeline.fps),
        videoGenerateAudio:"true", videoDraft:"false", videoReturnLastFrame:"false", videoWatermark:"false",
        channels:[{...channel, models:[workflowId], modelProfiles:[{...profile, capabilitySource:"user", capabilityConfig:{
            ...capability, video:{...video, operations:["image_to_video"], defaultOperation:"image_to_video", ratios:["16:9"], resolutions:["720p"],
                duration:{...presets.videoCapability.duration,selection:"range"}, generateAudio:{supported:true,default:true},
                references:{...video.references,maxImages:1,maxVideos:0,maxAudios:0}},
        }}]}],
    };
}
