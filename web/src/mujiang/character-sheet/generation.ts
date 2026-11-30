import { modelOptionName, normalizeModelOptionValue, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

export const CHARACTER_SHEET_MODEL = "gpt-image-2.5";

export function characterSheetModel(config: AiConfig, preferred?: string) {
    const options = selectableModelsByCapability(config, "image").filter((option) => modelOptionName(option) === CHARACTER_SHEET_MODEL);
    for (const value of [preferred, config.imageModel]) {
        if (!value) continue;
        const model = normalizeModelOptionValue(value, config.channels);
        if (options.includes(model)) return model;
    }
    return options[0] || "";
}

export function characterSheetIssue(prompt: string, referenceCount: number) {
    const missing = [...new Set([...prompt.matchAll(/[｛{]\s*(角色名|服装|标志物|鞋)\s*[}｝]/gu)].map((match) => match[1]))];
    if (missing.length) return `请先补全角色设定图提示词中的${missing.join("、")}`;
    if (!prompt.trim()) return "请先填写角色设定图提示词";
    if (!referenceCount) return "请连接创建角色设定图时选中的原始参考图";
    return "";
}
