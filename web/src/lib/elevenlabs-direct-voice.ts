import { decodeChannelModel, encodeChannelModel, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeMetadata } from "@/types/canvas";
import type { ProjectAsset } from "@/services/api/projects";

import { elevenLabsSpeechOptions } from "./elevenlabs-speech-options";
import { ELEVENLABS_PLUGIN_CHANNEL_ID } from "./plugin-managed-channel";

/** 模型目录（插件 mujiangModels）的首选模型；未连角色卡直接选音色时默认用它。 */
export const ELEVENLABS_DEFAULT_SPEECH_MODEL = encodeChannelModel(ELEVENLABS_PLUGIN_CHANNEL_ID, "eleven_v4");

export const ELEVENLABS_LANGUAGE_OPTIONS = [
    { value: "", label: "跟随音色" },
    { value: "zh", label: "普通话" },
    { value: "yue", label: "粤语" },
    { value: "en", label: "英语" },
    { value: "ja", label: "日语" },
    { value: "ko", label: "韩语" },
] as const;

/** 节点上直接音色的字段；选择、保存、重开与提交都读写这一组。 */
export type CanvasDirectVoiceFields = Pick<CanvasNodeMetadata, "voiceProfileId" | "voiceId" | "voiceName" | "voiceLanguage">;

export type DirectVoiceOption = {
    key: string;
    source: "project" | "account";
    name: string;
    detail?: string;
    previewUrl?: string;
    voiceProfileId?: string;
    voiceId?: string;
};

export function isElevenLabsSpeechModel(model: string | undefined) {
    return decodeChannelModel((model || "").trim())?.channelId === ELEVENLABS_PLUGIN_CHANNEL_ID;
}

/** 当前已启用渠道里可选的 ElevenLabs 配音模型：首选 eleven_v4，否则取该渠道第一个音频模型。 */
export function defaultElevenLabsSpeechModel(config: AiConfig) {
    const audioModels = selectableModelsByCapability(config, "audio").filter(isElevenLabsSpeechModel);
    return audioModels.includes(ELEVENLABS_DEFAULT_SPEECH_MODEL) ? ELEVENLABS_DEFAULT_SPEECH_MODEL : audioModels[0] || "";
}

/** 项目音色：项目角色卡已绑定的 ElevenLabs 档案，按档案去重并带上使用它的角色名。 */
export function projectElevenLabsVoiceOptions(assets: readonly ProjectAsset[]): DirectVoiceOption[] {
    const byProfile = new Map<string, { option: DirectVoiceOption; characters: string[] }>();
    for (const asset of assets) {
        const profile = asset.character?.voice?.profile;
        if (!profile?.id || profile.provider !== ELEVENLABS_PLUGIN_CHANNEL_ID) continue;
        const existing = byProfile.get(profile.id);
        if (existing) {
            existing.characters.push(asset.title);
            continue;
        }
        byProfile.set(profile.id, { option: { key: `profile:${profile.id}`, source: "project", name: profile.name, voiceProfileId: profile.id }, characters: [asset.title] });
    }
    return [...byProfile.values()].map(({ option, characters }) => ({ ...option, detail: characters.join("、") }));
}

/** 选一项音色时写入节点的字段：项目档案与账号 Voice ID 互斥，另一项清空。 */
export function directVoicePatch(option: DirectVoiceOption): CanvasDirectVoiceFields {
    return option.voiceProfileId
        ? { voiceProfileId: option.voiceProfileId, voiceId: undefined, voiceName: option.name }
        : { voiceProfileId: undefined, voiceId: option.voiceId, voiceName: option.name };
}

export function hasDirectVoice(metadata: CanvasDirectVoiceFields | undefined) {
    return Boolean(metadata?.voiceProfileId || metadata?.voiceId);
}

/**
 * 未连角色卡时的直接音色。角色卡优先：只要连了角色卡就不使用节点上的直接音色。
 * 只有 ElevenLabs 渠道模型才读取，避免其他模型误带 ElevenLabs 音色。
 */
export function resolveDirectVoice(model: string, metadata: CanvasDirectVoiceFields | undefined, characterCount: number): { voiceProfileId: string } | { voiceId: string } | undefined {
    if (characterCount > 0 || !isElevenLabsSpeechModel(model)) return undefined;
    if (metadata?.voiceProfileId) return { voiceProfileId: metadata.voiceProfileId };
    if (metadata?.voiceId) return { voiceId: metadata.voiceId };
    return undefined;
}

type AudioVoiceContext = {
    characterReferences: readonly unknown[];
    resolvedCharacterVoices: ReadonlyArray<{ voiceKey?: string; language?: string; elevenLabsSettings?: Record<string, number> }>;
};

/**
 * 配音任务里与音色相关的字段，提交与重试共用这一处：
 * 角色卡优先；未连角色卡时带节点直接音色（voiceProfileId 或 voiceId 择一）；节点语言优先于角色语言。
 */
export function audioVoiceTaskFields(model: string, source: (CanvasDirectVoiceFields & Pick<CanvasNodeMetadata, "providerOptions">) | undefined, context: AudioVoiceContext) {
    const characterVoice = context.resolvedCharacterVoices[0];
    const direct = resolveDirectVoice(model, source, context.characterReferences.length);
    const language = source?.voiceLanguage || characterVoice?.language;
    return {
        providerOptions: elevenLabsSpeechOptions(model, source?.providerOptions, language, characterVoice?.elevenLabsSettings),
        resolvedCharacterVoiceKey: characterVoice?.voiceKey,
        ...(direct ?? {}),
        ...(source?.voiceLanguage ? { voiceLanguage: source.voiceLanguage } : {}),
    };
}
