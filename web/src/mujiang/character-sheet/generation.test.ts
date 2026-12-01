import assert from "node:assert/strict";
import { test } from "node:test";
import { buildNodeGenerationContext, resolveCanvasNodeGenerationPreview } from "@/components/canvas/canvas-node-generation";
import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { prepareBackendGenerationTask } from "@/services/api/generation-task";
import { createModelChannel, defaultConfig, normalizeConfigSnapshot } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";
import { COMFYUI_PLUGIN_CHANNEL_ID, COMFYUI_PLUGIN_INTERFACE } from "@/mujiang/comfyui/contract";
import { defaultImageCapabilityConfig } from "@/lib/model-capabilities";
import { characterSheetIssue, characterSheetModel, characterSheetModelOptions } from "./generation";

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:" + id }), id });
const costume = image("costume");
const face = image("face");
const sheet = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { characterSheetSourceId: costume.id });
const nodes = [costume, sheet, face];
const edge = (fromNodeId: string) => ({ id: fromNodeId, fromNodeId, toNodeId: sheet.id });
const config = { ...defaultConfig, channels: [createModelChannel({ id: "fixture", models: ["gpt-image-2.5-flare"] })] };
const prompt = "金簪，绯色长裙，金钗，绣鞋";

test("角色图保留原始图，用户手动连接的同脸图成为第一张请求图片", async () => {
    const single = buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id)], prompt, []);
    assert.deepEqual(single.referenceImages.map((image) => image.id), ["costume"]);
    const { referenceImages } = buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id), edge(face.id)], prompt, []);
    const selected = buildGenerationConfig(config, sheet, "image");
    const task = await prepareBackendGenerationTask({ mode: "image", prompt, config: selected, referenceImages });
    assert.equal(task.model, "fixture::gpt-image-2.5-flare");
    const input = task.input!;
    assert.equal((input.config as typeof selected).size, "3:2");
    assert.equal((input.config as typeof selected).quality, "high");
    assert.deepEqual((input.referenceImages as Array<{storageKey:string}>).map((ref) => ref.storageKey), ["resource:face", "resource:costume"]);
});

test("模板预览和执行都阻止未填写的提示词、断开的原图", () => {
    for (const field of ["角色名", "服装", "标志物", "鞋"]) {
        const draft = prompt + "{" + field + "}";
        assert.ok(resolveCanvasNodeGenerationPreview(sheet, "image", draft, nodes, [edge(costume.id)], []).preflightError.includes(field));
        assert.throws(() => buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id)], draft, []), /请先补全/);
    }
    assert.throws(() => buildNodeGenerationContext(sheet.id, nodes, [edge(face.id)], prompt, []), /原始参考图/);
    assert.equal(characterSheetIssue(prompt, 2), "");
    assert.equal(characterSheetModel({ ...config, channels: [] }), "");
    assert.doesNotThrow(() => buildNodeGenerationContext(costume.id, nodes, [], "{角色名}", []));
});

test("默认使用首个启用的 gpt-image 原名，显式选择可覆盖并清空", () => {
    const channels = [
        createModelChannel({ id: "off", enabled: false, models: ["gpt-image-disabled"] }),
        createModelChannel({ id: "image", models: ["gpt-image-2.5-flare", "gpt-image-other", "dall-e-3"] }),
    ];
    const auto = { ...config, channels, imageModel: "image::gpt-image-other" };
    assert.equal(characterSheetModel(auto), "image::gpt-image-2.5-flare");
    const chosen = { ...auto, characterSheetModel: "image::dall-e-3" };
    assert.equal(buildGenerationConfig(chosen, sheet, "image").model, "image::dall-e-3");
    const existing = { ...sheet, metadata: { ...sheet.metadata, model: "image::gpt-image-other" } };
    assert.equal(buildGenerationConfig(chosen, existing, "image").model, "image::gpt-image-other");
    const legacy = { ...sheet, metadata: { ...sheet.metadata, model: "image::gpt-image-2.5" } };
    assert.equal(buildGenerationConfig(chosen, legacy, "image").model, "image::dall-e-3");
    assert.equal(buildGenerationConfig(auto, legacy, "image").model, "image::gpt-image-2.5-flare");
    assert.equal(characterSheetModel({ ...chosen, characterSheetModel: "" }), "image::gpt-image-2.5-flare");
    assert.equal(characterSheetModel({ ...chosen, characterSheetModel: "off::gpt-image-disabled" }), "");
    assert.equal(characterSheetModel(normalizeConfigSnapshot({ config: JSON.parse(JSON.stringify(chosen)) }).config), "image::dall-e-3");
    assert.equal(characterSheetModel({ ...chosen, channels: [channels[0]!] }), "");
});

test("混合渠道按每个模型声明的类型和图像输入能力筛选", () => {
    const limit = defaultImageCapabilityConfig("openai-image", "custom");
    const channel = createModelChannel({
        id: "mixed", interfaceType: "openai-image",
        models: ["custom-edit", "audio-workflow", "video-workflow", "text-workflow", "zero-ref", "text-input"],
        modelProfiles: [
            { model: "custom-edit", capability: "image", inputModalities: ["text", "image"] },
            { model: "audio-workflow", capability: "audio", protocol: "custom-provider" },
            { model: "video-workflow", capability: "video", protocol: "custom-provider" },
            { model: "text-workflow", capability: "text", protocol: "custom-provider" },
            { model: "zero-ref", capability: "image", capabilityConfig: { version: 1, image: { ...limit, references: { ...limit.references, maxImages: 0 } } } },
            { model: "text-input", capability: "image", inputModalities: ["text"] },
        ],
    });
    const managed = createModelChannel({ id: "speech-plugin", ownerPluginId: "speech-provider",
        interfaceType: "custom-speech-module", models: ["mislabelled"],
        modelProfiles: [{ model: "mislabelled", capability: "image", protocol: "openai-image" }] });
    assert.deepEqual(characterSheetModelOptions({ ...config, channels: [channel, managed] }), ["mixed::custom-edit"]);
});

test("旧的图片 profile 不能覆盖工作流声明的文生图或视频用途", () => {
    const workflows = [
        { workflowId: "old-video", capability: "video", usageSlot: "video_i2v" },
        { workflowId: "old-t2i", capability: "image", usageSlot: "image_t2i" },
        { workflowId: "old-edit", capability: "image", usageSlot: "image_edit" },
    ];
    const models = workflows.map(workflow => workflow.workflowId);
    const channel = createModelChannel({ id: COMFYUI_PLUGIN_CHANNEL_ID, interfaceType: COMFYUI_PLUGIN_INTERFACE,
        models, modelProfiles: models.map(model => ({ model, capability: "image", protocol: COMFYUI_PLUGIN_INTERFACE })) });
    const legacyConfig = { ...config, channels: [channel], comfyUI: { enabled: true, workflows } };
    assert.deepEqual(characterSheetModelOptions(legacyConfig), [COMFYUI_PLUGIN_CHANNEL_ID + "::old-edit"]);
});
