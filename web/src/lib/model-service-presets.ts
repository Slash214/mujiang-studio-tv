import { isPluginManagedChannel, updatePluginChannelAccess } from "@/lib/plugin-managed-channel";
import type { AiConfig, ModelChannel, ModelCapability } from "@/stores/use-config-store";
import { createModelChannel } from "@/stores/use-config-store";
import { defaultModelCapabilityConfig, hasUserModelCapability, hasVersionedModelCapability } from "@/lib/model-capabilities";
import { inferProtocolCapabilityFromModel, modelProtocolDefinition, modelProtocolDefinitionFor, protocolForEndpointHint, type ModelProtocolDefinition } from "@/lib/model-protocols";
import { cleanChannelBaseUrl, isRawChannelBaseUrl } from "@/lib/channel-url";
import { catalogEndpointCapability, type ChannelModelCatalogItem } from "@/lib/channel-model-catalog";
import { serviceCredentialGuide } from "@/lib/service-credentials";

export type ModelServicePresetId = "compatible" | "openai" | "gemini" | "ark" | (string & {});

export type ModelServicePresetItem = {
    id: ModelServicePresetId;
    readonly name: string;
    readonly subtitle: string;
    readonly icon: string;
    readonly baseUrl: string;
    readonly website?: string;
    apiFormat: "openai" | "gemini";
};

const COMPATIBLE_PRESET: ModelServicePresetItem = {
    id: "compatible",
    name: "第三方模型服务",
    subtitle: "OpenAI 兼容 API · 中转服务",
    icon: "OpenAI",
    baseUrl: "",
    apiFormat: "openai",
};

const DIRECT_SERVICE_PRESETS: readonly ModelServicePresetItem[] = [
    { id: "openai", name: "OpenAI", subtitle: "文本 · 图片（Sora 已停用）", icon: "OpenAI", baseUrl: "https://api.openai.com/v1", apiFormat: "openai" },
    { id: "gemini", name: "Google Gemini", subtitle: "文本 · 图片（Veo 已停用）", icon: "Gemini", baseUrl: "https://generativelanguage.googleapis.com", apiFormat: "gemini" },
    { id: "ark", name: "火山方舟", subtitle: "文本 · 即梦图片 · Seedance 视频", icon: "Volcengine", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", apiFormat: "openai" },
];



export const MODEL_SERVICE_PRESETS = [COMPATIBLE_PRESET, ...DIRECT_SERVICE_PRESETS];

export const CAPABILITY_LABELS: Record<ModelCapability, string> = { text: "文本", image: "图片", video: "视频", audio: "音频" };


export function isTopazUpscaleChannel(channel: Pick<ModelChannel, "id" | "models">): boolean {
    return channel.id === "fal-topaz-upscale" || channel.models.some(model => model.replace(/^\/+/, "").startsWith("topaz/upscale/"));
}

export function servicePresetFor(channel: ModelChannel): ModelServicePresetId {
    try {
        const host = new URL(channel.baseUrl).hostname;
        if (host === "api.openai.com") return "openai";
        if (host === "generativelanguage.googleapis.com") return "gemini";
        if (/^ark\.[a-z0-9-]+\.(?:volces|bytepluses)\.com$/.test(host)) return "ark";
    } catch { /* An unfinished connection has no provider identity yet. */ }
    return "compatible";
}

// 内置接口自带的服务商预设（DeepSeek、Kimi 等）：同一种接口，只是名字和默认地址不同。
export type VendorPreset = { id: string; label: string; baseUrl: string; protocol: string };
export function vendorPresets(protocols: ModelProtocolDefinition[]): VendorPreset[] {
    const seen = new Set<string>();
    return protocols.flatMap((protocol) => protocol.enabled === false ? [] : (protocol.presets || []).map((preset) => ({ ...preset, protocol: protocol.value })))
        .filter((preset) => !seen.has(preset.id) && Boolean(seen.add(preset.id)));
}
export function vendorPresetFor(channel: Pick<ModelChannel, "baseUrl">, presets: VendorPreset[]): VendorPreset | undefined {
    const address = channel.baseUrl.trim().replace(/\/+$/, "").toLowerCase();
    return address ? presets.find((preset) => preset.baseUrl.replace(/\/+$/, "").toLowerCase() === address) : undefined;
}
export function createVendorPresetChannel(preset: VendorPreset, channelId: string): ModelChannel {
    return {
        ...createModelChannel({ id: channelId, apiFormat: "openai" }),
        name: preset.label,
        baseUrl: preset.baseUrl,
        interfaceType: preset.protocol,
    };
}

// 插件用 JS 接入的生成服务，在「选择服务商」里各占一项。
export function pluginServices(protocols: ModelProtocolDefinition[]): ModelProtocolDefinition[] {
    const seen = new Set<string>();
    return protocols.filter((item) => item.module && item.enabled !== false && !seen.has(item.value) && seen.add(item.value));
}

export function createPluginServiceChannel(service: ModelProtocolDefinition, channelId: string): ModelChannel {
    return {
        ...createModelChannel({ id: channelId, apiFormat: "openai" }),
        name: service.label,
        baseUrl: service.baseUrl || "",
        interfaceType: service.value,
    };
}

export function createServicePresetChannel(id: ModelServicePresetId, channelId: string): ModelChannel {
    const preset = MODEL_SERVICE_PRESETS.find((item) => item.id === id) ?? COMPATIBLE_PRESET;
    return {
        ...createModelChannel({ id: channelId, apiFormat: preset.apiFormat }),
        name: id === "compatible" ? "" : preset.name,
        baseUrl: preset.baseUrl,
    };
}

// Endpoint metadata is a hint, only resolve to protocols the host actually offers.
export function serviceModelProfile(channel: ModelChannel, item: ChannelModelCatalogItem, protocols: ModelProtocolDefinition[], explicitCapability?: ModelCapability): NonNullable<ModelChannel["modelProfiles"]>[number] {
    const preset = channel.apiFormat === "gemini" ? "gemini" : servicePresetFor(channel);
    const existing = channel.modelProfiles?.find((profile) => profile.model === item.id);
    if (existing?.protocol && !explicitCapability) {
        const matching = protocols.filter((p) => p.value === existing.protocol && p.enabled !== false);
        if (matching.some((p) => p.module)) {
            const nextCapability = item.modelType || existing.capability;
            const usable = (nextCapability ? matching.find((p) => p.capability === nextCapability) : undefined) ?? matching[0];
            const capabilityChanged = Boolean(nextCapability && existing.capability && nextCapability !== existing.capability);
            const keepUser = hasUserModelCapability(existing) && !capabilityChanged;
            const keepVersioned = !capabilityChanged && hasVersionedModelCapability(existing, nextCapability);
            const nextConfig = keepUser || keepVersioned
                ? existing.capabilityConfig
                : (nextCapability === "image" || nextCapability === "video") && usable
                  ? defaultModelCapabilityConfig(usable.value, item.id, protocols)
                  : undefined;
            const inputModalities = item.inputModalities?.length ? item.inputModalities : existing.inputModalities;
            return {
                ...existing,
                displayName: item.displayName || existing.displayName,
                capability: nextCapability,
                protocol: usable?.value ?? existing.protocol,
                ...(inputModalities?.length ? { inputModalities } : {}),
                authType: usable ? usable.authType : existing.authType,
                capabilitySource: keepUser ? "user" : undefined,
                capabilityConfig: nextConfig,
            };
        }
        const definition = modelProtocolDefinition(existing.protocol, protocols);
        const usable = definition && definition.enabled !== false ? definition : undefined;
        const workflow = usable?.workflows?.find((w) => w.id === item.id && w.capability === "video");
        const projectedWorkflowConfig =
            workflow && !hasUserModelCapability(existing) && !hasVersionedModelCapability(existing, "video")
                ? defaultModelCapabilityConfig(usable!.value, item.id, protocols)
                : undefined;
        const repairedCapabilityConfig =
            projectedWorkflowConfig && JSON.stringify(projectedWorkflowConfig) !== JSON.stringify(existing.capabilityConfig)
                ? projectedWorkflowConfig
                : existing.capabilityConfig;
        const nextInputModalities = item.inputModalities?.length ? item.inputModalities : existing.inputModalities;
        const inputModalitiesChanged = JSON.stringify(nextInputModalities || []) !== JSON.stringify(existing.inputModalities || []);
        // 旧 ID 落盘时换成现在的 ID，下次打开就是新 ID。
        if (usable && (usable.value !== existing.protocol || usable.authType !== existing.authType || repairedCapabilityConfig !== existing.capabilityConfig || inputModalitiesChanged)) {
            return { ...existing, protocol: usable.value, authType: usable.authType, capabilityConfig: repairedCapabilityConfig, ...(nextInputModalities?.length ? { inputModalities: nextInputModalities } : {}) };
        }
            return inputModalitiesChanged ? { ...existing, ...(nextInputModalities?.length ? { inputModalities: nextInputModalities } : {}) } : existing;
    }
    const fullvideoFull = ["sd-native-full-2.0", "sd-native-full-2.5", "原生不卡人脸-全参2.0", "原生不卡人脸-全参2.5"].includes(item.id);
    const capability = explicitCapability || existing?.capability || item.modelType || catalogEndpointCapability(item) || (fullvideoFull ? "video" : inferProtocolCapabilityFromModel(item.id));
    const baseCandidates: Partial<Record<ModelServicePresetId, Partial<Record<ModelCapability, string>>>> = {
        compatible: {text:"chat-completion",audio:"openai-audio",image:"openai-image"},
        openai: { text: "openai-response", image: "openai-image", video: "newapi" },
        gemini: { text: "gemini-generate-content", image: "gemini-image", video: "gemini-veo" },
        ark: { text: "chat-completion", image: "volcengine-ark-image", video: "volcengine-ark-video" },
    };
    const candidates = baseCandidates[preset] ?? {};
    const presetEndpointOverrides: Record<string, string> = { "openai-video": "newapi", "openai-videos": "newapi", "video-generations-json": "video-generations-json", "volcengine-ark-video": "volcengine-ark-video" };
    const endpoint = item.supportedEndpointTypes
        ?.map((value) => protocolForEndpointHint([value], presetEndpointOverrides))
        .find((id) => Boolean(id) && protocols.some((p) => p.value === id && p.capability === capability && p.enabled !== false));
    const inherited = modelProtocolDefinitionFor(channel.interfaceType, capability, protocols)?.value;
    let proposed = inherited || endpoint || candidates[capability];
    // Model names identify a family, not a provider's wire protocol. Ask the
    // user to select its contract unless the catalog explicitly declares it.
    if (fullvideoFull && capability === "video" && !inherited) proposed = item.supportedEndpointTypes?.includes("full-video") ? "full-video" : undefined;
    const definition = protocols.find((p) => p.value === proposed && p.capability === capability && p.enabled !== false);
    const protocol = definition?.value;
    const inputModalities = item.inputModalities?.length ? item.inputModalities : existing?.inputModalities;
    return { ...existing, model: item.id, displayName: existing?.displayName || item.displayName, capability, protocol, ...(inputModalities?.length ? { inputModalities } : {}), authType: definition ? definition.authType : existing?.authType, capabilitySource: existing?.capability === capability ? existing.capabilitySource : undefined, capabilityConfig: existing?.capability === capability && existing.capabilityConfig ? existing.capabilityConfig : (capability === "image" || capability === "video") && protocol ? defaultModelCapabilityConfig(protocol, item.id, protocols) : undefined };
}

export function channelAllowsEmptyAPIKey(channel: Pick<ModelChannel, "models" | "modelProfiles" | "interfaceType">, protocols?: ModelProtocolDefinition[]) {
    const models = (channel.models || []).map((model) => model.trim()).filter(Boolean);
    // 还没选模型时，按渠道默认接口判断；插件服务（如本机 ComfyUI）可能不需要密钥。
    if (!models.length) return Boolean(channel.interfaceType) && modelProtocolDefinition(channel.interfaceType, protocols)?.authType === "none";
    return models.every((model) => {
        const profile = channel.modelProfiles?.find((item) => item.model === model);
        const protocolId = profile?.protocol || channel.interfaceType;
        if (!protocolId) return false;
        const listed = modelProtocolDefinition(protocolId, protocols);
        const auth = listed ? listed.authType : profile?.authType;
        return auth === "none";
    });
}

export function serviceConnectionError(channel: ModelChannel, options?: { protocols?: ModelProtocolDefinition[]; requireCredential?: boolean }): string {
    if (channel.referenceAssetOrigin?.trim()) {
        try {
            const origin = new URL(channel.referenceAssetOrigin.trim());
            if (!["https:", "http:"].includes(origin.protocol) || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== "/") return "素材服务地址只填写源站，不包含路径、账号或查询参数。公网请使用 HTTPS；本机、局域网或 CGNAT 可使用 HTTP 和端口";
        } catch { return "请填写完整的素材服务地址"; }
    }
    try {
        const rawBaseUrl = channel.baseUrl.trim();
        const targetBaseUrl = isRawChannelBaseUrl(rawBaseUrl) ? cleanChannelBaseUrl(rawBaseUrl) : rawBaseUrl;
        const url = new URL(targetBaseUrl);
        if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return "请填写不含账号、查询参数或片段的 HTTP(S) 服务地址";
        if (/\/(chat\/completions|responses|images\/generations|models)\/?$/i.test(url.pathname)) return "请填写服务的基础地址，不要包含模型或生成接口路径";
    } catch { return "请填写完整的服务地址，例如 https://api.example.com/v1"; }
    if (options?.requireCredential !== false) {
        const credential = serviceCredentialGuide(channel, options?.protocols);
        if (credential.conflict) return credential.conflict;
        if (!channel.apiKey.trim() && !channel.hasApiKey && !channelAllowsEmptyAPIKey(channel, options?.protocols)) return `请填写 ${credential.apiKeyLabel}`;
        // 空的 Secret Key 栏有两种意思：还没填，或者后端已经存着一份（回读时被清空）。后端会把
        // 「这份密钥到底存没存」作为 hasApiKey/hasSecretKey 返回，只认这个标记，不靠
        // 「连接已经存在」推断——改协议后旧的空密钥仍然是空，后端沿用不了任何东西。
        if (credential.secretKeyRequired && !channel.secretKey?.trim() && channel.hasSecretKey !== true) return `请填写 ${credential.secretKeyLabel}：这个接口要两个密钥，缺一个会签名失败`;
    }
    return "";
}

export function mergeSavedServiceChannel<T extends Pick<AiConfig, "channels" | "model" | "imageModel" | "videoModel" | "textModel" | "audioModel" | "assistantModel" | "mediaReviewModel">>(
    latest: T,
    channel: ModelChannel,
): { channels: ModelChannel[]; baseConfig: T; mergedChannel: ModelChannel } {
    const current = latest.channels.find(item => item.id === channel.id);
    if (!current && isPluginManagedChannel(channel)) throw new Error("插件渠道已关闭，请重新打开设置");
    const mergedChannel = current && isPluginManagedChannel(current) ? updatePluginChannelAccess(current, channel) : channel;
    const channels = current ? latest.channels.map(item => item.id === channel.id ? mergedChannel : item) : [...latest.channels, mergedChannel];
    return { channels, baseConfig: latest, mergedChannel };
}

