import { localTextToImage } from "@/mujiang/comfyui/image-workflows";
import { modelOptionName, normalizeModelOptionValue, resolveModelChannel, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

export function characterSheetModelOptions(config: AiConfig) {
    return selectableModelsByCapability(config, "image").filter((model) =>
        resolveModelChannel(config, model).enabled !== false && !localTextToImage(model));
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
