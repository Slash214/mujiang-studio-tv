import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { modelProtocolCapability } from "@/lib/model-protocols";
import { readComfyUISettings, workflowIdFromPluginModel } from "@/mujiang/comfyui/contract";
import { localTextToImage } from "@/mujiang/comfyui/image-workflows";
import { channelModelProfile, modelOptionName, normalizeModelOptionValue, resolveModelChannel, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

export function characterSheetModelOptions(config: AiConfig) {
    const workflows = new Map(readComfyUISettings(config).workflows.map(workflow => [workflow.workflowId, workflow]));
    return selectableModelsByCapability(config, "image").filter((model) => {
        const channel = resolveModelChannel(config, model);
        const profile = channelModelProfile(channel, modelOptionName(model));
        // Plugin-managed channels execute through their registered protocol; older profiles can name an unrelated route.
        if (channel.ownerPluginId && channel.interfaceType && profile?.protocol && profile.protocol !== channel.interfaceType) return false;
        const workflowId = workflowIdFromPluginModel(model);
        const workflow = workflowId ? workflows.get(workflowId) : undefined;
        if (workflow && (workflow.capability !== "image" || (workflow.usageSlot && workflow.usageSlot !== "image_edit"))) return false;
        const protocolCapability = modelProtocolCapability(profile?.protocol || channel.interfaceType);
        if (channel.enabled === false || (profile && profile.capability !== "image")
            || (protocolCapability && protocolCapability !== "image") || localTextToImage(model)) return false;
        if (profile?.inputModalities?.length && !profile.inputModalities.includes("image")) return false;
        const declaredLimit = profile?.capabilityConfig?.image?.references?.maxImages;
        return (declaredLimit ?? modelCapabilityConfigFor(config, model).image?.references.maxImages ?? 0) > 0;
    });
}

export function characterSheetModel(config: AiConfig, nodeModel?: string) {
    const options = characterSheetModelOptions(config);
    const selected = normalizeModelOptionValue(nodeModel, config.channels);
    if (selected && options.includes(selected)) return selected;
    const preferred = normalizeModelOptionValue(config.characterSheetModel, config.channels);
    if (config.characterSheetModel?.trim()) return options.includes(preferred) ? preferred : "";
    return options.find((model) => modelOptionName(model).toLowerCase().startsWith("gpt-image")) || "";
}

export function characterSheetIssue(prompt: string, referenceCount: number) {
    const missing = [...new Set([...prompt.matchAll(/[｛{]\s*(角色名|服装|标志物|鞋)\s*[}｝]/gu)].map((match) => match[1]))];
    if (missing.length) return `请先补全角色设定图提示词中的${missing.join("、")}`;
    if (!prompt.trim()) return "请先填写角色设定图提示词";
    if (!referenceCount) return "请连接创建角色设定图时选中的原始参考图";
    return "";
}
