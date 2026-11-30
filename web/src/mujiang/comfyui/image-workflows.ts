import catalog from "../../../../plugins/mujiang-comfyui/presets.json";
import { mergedImageCapabilityConfig } from "@/lib/model-selection";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeMetadata, StoryboardRow } from "@/types/canvas";
import { COMFYUI_PLUGIN_CHANNEL_ID, workflowIdFromPluginModel, type ComfyWorkflow } from "./contract";

export const imageWorkflows: ComfyWorkflow[] = catalog.workflows.flatMap((workflow) => {
    if (workflow.capability !== "image" || (workflow.usageSlot !== "image_edit" && workflow.usageSlot !== "image_t2i")) return [];
    return [{ workflowId: workflow.id, title: workflow.title, capability: "image", usageSlot: workflow.usageSlot }];
});
export const mossId = "moss-image-t2i-bbox";
export const editId = "h3-image-edit";
export const namespace = COMFYUI_PLUGIN_CHANNEL_ID;
export const imageSizes = (id: string) => (id === mossId ? ["2560x1440", "1440x2560", "2688x1536", "1920x1088", "1088x1920", "1664x928", "928x1664", "1024x1024"] : ["2560x1440", "1440x2560", "2688x1536"]);
export const isLocalImageId = (id?: string) => Boolean(id && imageWorkflows.some((w) => w.workflowId === id));
export function localTextToImage(model?: string) {
    const id = workflowIdFromPluginModel(model);
    return id === "h3-image-t2i" || id === mossId;
}

export function localImageSize(id: string, requested?: string) {
    const sizes = imageSizes(id);
    if (requested && sizes.includes(requested)) return requested;
    return sizes[requested === "9:16" || requested === "portrait" ? 1 : 0];
}

function supportedStoryboardSize(config: AiConfig, model: string, ratio: string) {
    const profile = mergedImageCapabilityConfig(config, model).size;
    if (profile.values.includes(ratio)) return ratio;
    const [w, h] = ratio.split(":").map(Number);
    if (!(w > 0 && h > 0)) return profile.default;
    if (profile.allowCustom) return profile.parameter === "aspect_ratio" ? ratio : w >= h ? "2560x1440" : "1440x2560";
    const distances = profile.values.flatMap((value) => {
        const [x, y] = value.split(/[:x]/).map(Number);
        return x > 0 && y > 0 ? [{ value, distance: Math.abs(Math.log(x / y / (w / h))) }] : [];
    });
    return distances.sort((a, b) => a.distance - b.distance)[0]?.value || profile.default;
}

export function storyboardImageSettings(row: StoryboardRow, existing: CanvasNodeMetadata | undefined, config: AiConfig, project?: { defaultImageModel?: string; aspectRatio?: string }) {
    const model = row.imageModel || project?.defaultImageModel || existing?.model || config.imageModel;
    const id = workflowIdFromPluginModel(model);
    const ratio = row.imageAspectRatio || project?.aspectRatio;
    const size = id && isLocalImageId(id) ? localImageSize(id, row.imageOutputSize || ratio || existing?.size || config.size) : ratio && model ? supportedStoryboardSize(config, model, ratio) : existing?.size;
    const providerOptions = row.localImageOptions && id && isLocalImageId(id) ? { ...existing?.providerOptions, [namespace]: { ...existing?.providerOptions?.[namespace], ...row.localImageOptions } } : undefined;
    return { ...(model ? { model } : {}), ...(size ? { size } : {}), ...(providerOptions ? { providerOptions } : {}) };
}
