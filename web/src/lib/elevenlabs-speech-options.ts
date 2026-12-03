import { decodeChannelModel } from "@/stores/use-config-store";
import type { CanvasNodeMetadata } from "@/types/canvas";
import { ELEVENLABS_PLUGIN_CHANNEL_ID } from "./plugin-managed-channel";

export function elevenLabsSpeechOptions(model: string, options: CanvasNodeMetadata["providerOptions"], language?: string, locked?: Record<string, number>) {
    if (decodeChannelModel(model)?.channelId !== ELEVENLABS_PLUGIN_CHANNEL_ID) return options;
    const value = language?.trim().toLowerCase() || "";
    const tag = /^([a-z]{2})(?:[-_][a-z0-9]+)*$/u.exec(value)?.[1];
    const cantonese = /粤语|粵語|广东话|廣東話|cantonese|(?:^|[-_])yue(?:$|[-_])/iu.test(value);
    const languageCode = cantonese ? "yue" : tag || (/^(?:中文|汉语|普通话|国语|mandarin|chinese)/iu.test(value) ? "zh" : undefined);
    return {
        ...options,
        [ELEVENLABS_PLUGIN_CHANNEL_ID]: { ...options?.[ELEVENLABS_PLUGIN_CHANNEL_ID], ...locked, language_code: languageCode },
    };
}
