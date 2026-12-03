import { bindProjectCharacterVoice, type ProjectCharacterDetail, type VoiceProfile } from "./projects";
import { compactApiParams, http } from "./request";

/**
 * ElevenLabs 音色库接口。密钥只在本机后端使用；前端只拿音色元数据、试听资源与档案。
 * 接口形状见 docs/content/docs/backend/http-api.mdx「ElevenLabs 角色音色」。
 */

export type ElevenLabsAccountVoice = {
    voiceId: string;
    name: string;
    category?: string;
    /** 性别、年龄、口音、语言等标签。 */
    labels?: Record<string, string>;
    description?: string;
    previewUrl?: string;
};

export type ElevenLabsAccountVoicePage = {
    voices: ElevenLabsAccountVoice[];
    nextPageToken?: string;
};

export type ElevenLabsDesignPreview = {
    generatedVoiceId: string;
    resourceId: string;
    durationMs?: number;
};

export type ElevenLabsDesignSaveInput = {
    language?: string;
    generatedVoiceId: string;
    name: string;
    description: string;
    sampleResourceId: string;
    projectId?: string;
    characterAssetId?: string;
};

export type ElevenLabsVoiceTarget = { projectId: string; characterAssetId: string };

const base = "/voice-profiles/elevenlabs";

/** 只读、免费：列出当前 ElevenLabs 账号里的音色。 */
export function listElevenLabsAccountVoices(params: { search?: string; pageToken?: string }, signal?: AbortSignal) {
    return http.get<ElevenLabsAccountVoicePage>(`${base}/account-voices`, {
        params: compactApiParams({ search: params.search?.trim(), pageToken: params.pageToken }),
        signal,
    });
}

/** 付费：按描述出试听。只在用户确认后调用，失败不重试。 */
export function designElevenLabsVoice(input: { description: string; previewText?: string; modelId?: string }, signal?: AbortSignal) {
    return http.post<ElevenLabsDesignPreview[]>(`${base}/design`, {
        description: input.description.trim(),
        modelId: input.modelId,
        ...(input.previewText?.trim() ? { previewText: input.previewText.trim() } : {}),
        confirmed: true,
    }, { signal });
}

/** 把选中的试听保存为正式音色、建档并绑定到角色；后端在同一事务里绑定并返回新角色版本。 */
export async function saveElevenLabsDesignedVoiceForCharacter(input: ElevenLabsDesignSaveInput & ElevenLabsVoiceTarget): Promise<ProjectCharacterDetail> {
    const saved = await http.post<{ profile: VoiceProfile; character?: ProjectCharacterDetail }>(`${base}/design/save`, input);
    if (!saved.character) throw new Error("音色已保存，但后端没有返回角色绑定结果，请重新打开角色查看");
    return saved.character;
}

/** 账号已有音色：先按 Voice ID 建档，再绑定到角色。 */
export async function bindElevenLabsAccountVoice(voice: ElevenLabsAccountVoice, target: ElevenLabsVoiceTarget, extra: { language?: string; timbre?: string } = {}) {
    const { profile } = await http.post<{ profile: VoiceProfile }>(base, {
        voiceId: voice.voiceId,
        name: voice.name,
        language: extra.language || voice.labels?.language || voice.labels?.accent || "",
        timbre: extra.timbre || voice.description || "",
    });
    return bindProjectCharacterVoice(target.projectId, target.characterAssetId, { voiceProfileId: profile.id });
}
