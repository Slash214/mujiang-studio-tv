import { useQuery } from "@tanstack/react-query";
import { http } from "@/services/api/request";
import type { CanvasNodeMetadata } from "@/types/canvas";
import { COMFYUI_PLUGIN_CHANNEL_ID } from "./contract";

type Duration = { frames: number; seconds: number };
export type VideoPresets = { durations: Duration[]; resolutions: { id: string; width: number; height: number }[] };


export function useVideoPresets() {
    return useQuery({
        queryKey: ["mujiang-comfyui", "presets"],
        queryFn: async ({ signal }) => {
            const response = await http.raw<VideoPresets>({ url: "/plugins/mujiang-comfyui/files/presets.json", method: "GET", signal });
            if (!Array.isArray(response.data?.durations) || !response.data.durations.length || !Array.isArray(response.data.resolutions)) {
                throw new Error("视频插件档位文件格式错误");
            }
            return response.data;
        },
    });
}

export function durationForSeconds(presets: VideoPresets, seconds: string) {
    return presets.durations.find((tier) => tier.seconds >= Number(seconds)) ?? presets.durations.at(-1);
}

export function nodeDuration(metadata: CanvasNodeMetadata | undefined, seconds: string, presets: VideoPresets) {
    const frames = metadata?.providerOptions?.[COMFYUI_PLUGIN_CHANNEL_ID]?.frames;
    return presets.durations.find((tier) => tier.frames === frames) ?? durationForSeconds(presets, seconds);
}

export function nodeVideoOptionPatch(metadata: CanvasNodeMetadata | undefined, option: {qualityMode: string} | {replaceDialogueTrack: boolean}) {
    const options = metadata?.providerOptions;
    return { providerOptions: { ...options, [COMFYUI_PLUGIN_CHANNEL_ID]: { ...options?.[COMFYUI_PLUGIN_CHANNEL_ID], ...option } } };
}

export function nodeDurationPatch(metadata: CanvasNodeMetadata | undefined, tier: Duration) {
    const options = metadata?.providerOptions;
    return {
        seconds: String(tier.seconds),
        providerOptions: { ...options, [COMFYUI_PLUGIN_CHANNEL_ID]: { ...options?.[COMFYUI_PLUGIN_CHANNEL_ID], frames: tier.frames } },
    };
}
