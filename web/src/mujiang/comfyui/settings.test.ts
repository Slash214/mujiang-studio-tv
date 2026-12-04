import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createModelChannel, defaultConfig } from "@/stores/use-config-store";

import { applyComfyChannel } from "./channel";
import { COMFYUI_PLUGIN_CHANNEL_ID, H3_ALLROUND_WORKFLOW_ID, allroundImageOrder, resolveVideoUsage, readComfyUISettings, type ComfyUISettings, type ComfyWorkflow } from "./contract";
import { ensureWorkflowFieldBindings, readWorkflowJson } from "./field-bindings";

const promptAndImage = {
    "2": { class_type: "CLIPTextEncode", inputs: { prompt: "a cat", clip: ["1", 0] } },
    "6": { class_type: "LoadImage", inputs: { image: "ref.png" } },
};

function imported(graph: Record<string, unknown>, usageSlot: ComfyWorkflow["usageSlot"]): ComfyWorkflow {
    return ensureWorkflowFieldBindings({
        kind: "workflow",
        workflowId: "wf",
        title: "wf",
        usageSlot,
        capability: usageSlot?.startsWith("video_") ? "video" : "image",
        workflowJson: readWorkflowJson(JSON.stringify(graph)),
    });
}

describe("ComfyUI 工作流导入", () => {
    test("一张参考图和一个提示词节点会绑上 referenceImage 与 prompt", () => {
        const workflow = imported(promptAndImage, "image_t2i");
        const fields = workflow.fields ?? [];
        const prompt = fields.find((field) => field.source === "prompt");
        const image = fields.find((field) => field.source === "referenceImage");
        assert.equal(fields.some((field) => field.fieldName === "clip"), false);
        assert.equal(prompt?.fieldName, "prompt");
        assert.equal(prompt?.classType, "CLIPTextEncode");
        assert.equal(prompt?.enabled, true);
        assert.equal(prompt?.sourceAutomatic, true);
        assert.equal(image?.classType, "LoadImage");
        assert.equal(image?.fieldName, "image");
        assert.equal(image?.imageOrder, 1);
        assert.equal(image?.sourceIndex, 0);
        assert.equal(image?.enabled, true);
        assert.equal(image?.required, false);
        assert.equal(image?.sourceAutomatic, true);
    });

    test("编辑器格式和坏 JSON 会被拒绝", () => {
        assert.throws(() => readWorkflowJson(JSON.stringify({ nodes: [] })), (error: unknown) => {
            assert.ok(error instanceof Error);
            assert.match(error.message, /Save \(API Format\)/);
            return true;
        });
        assert.throws(() => readWorkflowJson("{"), /无法解析/);
    });

    test("图片编辑的参考图必填，种子随机，保存节点关闭，用户改过的来源保留", () => {
        const workflow = imported({
            "1": { class_type: "KSampler", inputs: { seed: 1, model: ["9", 0] } },
            "2": { class_type: "SaveImage", inputs: { filename_prefix: "out", images: ["1", 0] } },
            "4": { class_type: "LoadImage", inputs: { image: "a.png" } },
            "3": { class_type: "LoadImage", inputs: { image: "b.png" } },
        }, "image_edit");
        const seed = workflow.fields?.find((field) => field.fieldName === "seed");
        assert.equal(seed?.randomEnabled, true);
        assert.equal(seed?.enabled, true);
        assert.equal(workflow.fields?.some((field) => field.fieldName === "model"), false);
        assert.equal(workflow.fields?.find((field) => field.fieldName === "filename_prefix")?.enabled, false);
        const images = (workflow.fields ?? []).filter((field) => field.source === "referenceImage");
        assert.deepEqual(images.map((field) => field.nodeId), ["3", "4"]);
        assert.deepEqual(images.map((field) => field.imageOrder), [1, 2]);
        assert.deepEqual(images.map((field) => field.sourceIndex), [0, 1]);
        assert.equal(images.every((field) => field.required === true), true);

        const edited: ComfyWorkflow = {
            ...workflow,
            fields: (workflow.fields ?? []).map((field) => field.nodeId === "3" ? { ...field, source: "mask", sourceAutomatic: false } : field),
        };
        const again = ensureWorkflowFieldBindings(edited);
        assert.equal(again.fields?.find((field) => field.nodeId === "3")?.source, "mask");
        assert.equal(again.fields?.find((field) => field.nodeId === "4")?.source, "referenceImage");
    });

    test("Omni 工作流的参考图、参考视频和参考音频都不是必填，提示词优先导演节点", () => {
        const workflow = imported({
            "1": { class_type: "MiniMaxH3ReferenceToVideo", inputs: { global_prompt: "omni" } },
            "8": { class_type: "CLIPTextEncode", inputs: { prompt: "clip" } },
            "5": { class_type: "MiniMaxH3Director", inputs: { global_prompt: "director", timeline_data: "{}", task_type: "omni" } },
            "2": { class_type: "LoadImage", inputs: { image: "a.png" } },
            "3": { class_type: "VHS_LoadVideo", inputs: { video: "a.mp4", filename: "a.mp4" } },
            "4": { class_type: "LoadAudio", inputs: { audio: "a.wav" } },
        }, "image_edit");
        const prompt = workflow.fields?.find((field) => field.source === "prompt");
        assert.equal(prompt?.classType, "MiniMaxH3Director");
        assert.equal(prompt?.fieldName, "global_prompt");
        assert.equal(workflow.fields?.find((field) => field.fieldName === "timeline_data")?.enabled, false);
        assert.equal(workflow.fields?.find((field) => field.fieldName === "task_type")?.enabled, false);
        assert.equal(workflow.fields?.find((field) => field.source === "referenceImage")?.required, false);
        assert.equal((workflow.fields ?? []).filter((field) => field.source === "referenceVideo").length, 1);
        assert.equal(workflow.fields?.find((field) => field.fieldName === "video")?.source, "referenceVideo");
        assert.equal(workflow.fields?.find((field) => field.fieldName === "filename")?.source, undefined);
        assert.equal(workflow.fields?.find((field) => field.source === "referenceVideo")?.required, false);
        assert.equal(workflow.fields?.find((field) => field.source === "referenceAudio")?.required, false);
        assert.equal(workflow.fields?.find((field) => field.classType === "LoadAudio")?.source, "referenceAudio");
    });
});

describe("ComfyUI 渠道", () => {
    const settings: ComfyUISettings = {
        enabled: true,
        baseUrl: "http://127.0.0.1:8188",
        capability: "video",
        workflowId: "vid1",
        workflows: [{
            kind: "workflow",
            workflowId: "vid1",
            title: "图生视频",
            capability: "video",
            usageSlot: "video_i2v",
            fields: [
                { nodeId: "1", classType: "LoadImage", fieldName: "image", source: "referenceImage", enabled: true },
                { nodeId: "2", classType: "LoadImage", fieldName: "image", source: "referenceImage", enabled: false },
                { nodeId: "3", classType: "VHS_LoadVideo", fieldName: "video", source: "referenceVideo", enabled: true },
            ],
        }],
        defaultWorkflows: { video_i2v: "vid1", video_t2v: "missing" },
    };

    test("显式选择将默认视频模型与工作流写入同一配置，其他编辑保留原模型", () => {
        const selected = applyComfyChannel(defaultConfig, settings, "vid1");
        assert.equal(selected.videoModel, "mujiang-comfyui::vid1");
        assert.equal(readComfyUISettings(selected).defaultWorkflows.video_i2v, "vid1");
        const other = { ...defaultConfig, videoModel: "other::video" };
        assert.equal(applyComfyChannel(other, settings).videoModel, other.videoModel);
    });

    test("全能 H3 与 IV2 共存，使用明确的首帧、八张角色参考和 720p 交付", () => {
        const id = H3_ALLROUND_WORKFLOW_ID;
        const workflow: ComfyWorkflow = { workflowId: id, capability: "video", usageSlot: "video_i2v" };
        const next = applyComfyChannel(defaultConfig, { ...settings, workflows: [...settings.workflows, workflow] }, id);
        const channel = next.channels.find(item => item.id === COMFYUI_PLUGIN_CHANNEL_ID)!;
        assert.deepEqual(channel.models, ["vid1", id]);
        const profile = channel.modelProfiles?.find(item => item.model === id);
        assert.deepEqual(profile?.capabilityConfig?.video?.resolutions, ["720p"]);
        assert.equal(profile?.capabilityConfig?.video?.references.maxImages, 9);
        const video = profile?.capabilityConfig?.video;
        assert.equal(video?.operationReferences?.image_to_video?.maxAudios, 3);
        assert.equal(video?.references.maxAudios, 3);
        assert.equal(video?.references.minAudioDurationSeconds, 2);
        assert.equal(video?.references.maxAudioDurationSeconds, 15);
        assert.equal(video?.references.maxAudioTotalDurationSeconds, 15);
        assert.equal(profile?.defaultOptions?.qualityMode, "refine720");
        assert.equal(next.videoModel, COMFYUI_PLUGIN_CHANNEL_ID + "::" + id);
        const refs = [{ id: "actor" }, { id: "frame" }, { id: "costume" }];
        assert.deepEqual(allroundImageOrder(refs, "frame").map(ref => ref.id), ["frame", "actor", "costume"]);
        assert.throws(() => allroundImageOrder(refs, "missing"), /首帧/);
    });

    test("启用的视频工作流写入 mujiang-comfyui，模型 ID 就是工作流 ID", () => {
        const other = createModelChannel({ id: "other", name: "其他", baseUrl: "https://example.com", apiKey: "k" });
        const existing = createModelChannel({
            id: COMFYUI_PLUGIN_CHANNEL_ID,
            name: "旧名称",
            baseUrl: "http://old.example",
            apiKey: "secret",
            sortOrder: 4,
            headers: [{ name: "X-Test", value: "1" }],
        });
        const next = applyComfyChannel({ ...defaultConfig, textModel: "local::gpt", channels: [other, existing] }, settings);
        assert.equal(next.textModel, "local::gpt");
        assert.deepEqual(next.channels.map((item) => item.id), ["other", "mujiang-comfyui"]);
        const channel = next.channels[1];
        assert.equal(channel.name, "ComfyUI");
        assert.equal(channel.baseUrl, settings.baseUrl);
        assert.equal(channel.apiKey, "secret");
        assert.equal(channel.sortOrder, 4);
        assert.deepEqual(channel.headers, [{ name: "X-Test", value: "1" }]);
        assert.equal(channel.apiFormat, "openai");
        assert.equal(channel.interfaceType, "mujiang-comfyui");
        assert.equal(channel.ownerPluginId, "mujiang-comfyui");
        assert.deepEqual(channel.models, ["vid1"]);
        assert.equal(channel.models.includes("mujiang-comfyui::vid1"), false);
        const profile = channel.modelProfiles?.find((item) => item.model === "vid1");
        assert.equal(profile?.authType, "none");
        assert.equal(profile?.protocol, "mujiang-comfyui");
        assert.equal(profile?.capability, "video");
        assert.equal(profile?.displayName, "图生视频");
        assert.equal(profile?.capabilityConfig?.video?.references.maxImages, 1);
        assert.equal(profile?.capabilityConfig?.video?.references.maxVideos, 1);
        assert.equal(profile?.capabilityConfig?.video?.references.maxAudios, 0);
        const video = profile?.capabilityConfig?.video;
        assert.ok(video);
        assert.deepEqual(video.generateAudio, { supported: true, default: true });
        video.generateAudio = { supported: true, default: false };
        const resaved = applyComfyChannel(next, settings);
        assert.deepEqual(resaved.channels[1]?.modelProfiles?.[0]?.capabilityConfig?.video?.generateAudio, video.generateAudio);


        const read = readComfyUISettings(next);
        assert.equal(read.enabled, true);
        assert.equal(read.baseUrl, settings.baseUrl);
        assert.equal(read.workflowId, "vid1");
        assert.equal(read.workflows[0]?.workflowId, "vid1");
        assert.equal(read.workflows[0]?.usageSlot, "video_i2v");
        assert.equal(read.workflows[0]?.fields?.[0]?.source, "referenceImage");
        assert.equal(read.defaultWorkflows.video_i2v, "vid1");
        assert.equal(read.defaultWorkflows.video_t2v, undefined);

        const disabled = applyComfyChannel(next, { ...settings, enabled: false });
        assert.equal(disabled.channels.some((item) => item.id === "mujiang-comfyui"), false);
        assert.equal(disabled.channels.some((item) => item.id === "other"), true);
        assert.equal(readComfyUISettings(disabled).enabled, false);

        const emptied = applyComfyChannel(next, { ...settings, workflows: [] });
        assert.equal(emptied.channels.some((item) => item.id === "mujiang-comfyui"), false);
    });
});

describe("幕匠视频素材路由", () => {
    test("Picture 可作首帧，单张或多张 Subject 只作身份参考", () => {
        assert.equal(resolveVideoUsage({ references: [{ kind: "Picture" }] }).slot, "video_i2v");
        for (const count of [1, 2]) {
            assert.equal(resolveVideoUsage({ references: Array.from({ length: count }, () => ({ kind: "Subject" })) }).slot, "video_r2v");
        }
    });

    test("IV2 首帧优先，并说明未使用的身份参考", () => {
        const refs = [{ kind: "Subject" }, { kind: "Picture" }] as const;
        const result = resolveVideoUsage({ references: refs });
        assert.equal(result.slot, "video_i2v");
        assert.equal(result.ignoreSubjects, true);
        assert.match(result.mode_reason, /忽略 Subject/);
        assert.equal(resolveVideoUsage({ hasStartFrame: true, references: [{ kind: "Subject" }], i2vSupportsSubjects: true }).ignoreSubjects, false);
    });

    test("仅绑定视频或音频时按 R2V 工作流声明接纳素材", () => {
        for (const kind of ["Video", "Audio"] as const) {
            const references = [{ kind }];
            assert.equal(resolveVideoUsage({ references, r2vSupports: { video: true, audio: true } }).slot, "video_r2v");
            assert.throws(() => resolveVideoUsage({ references }), /补首帧或参考图/);
        }
        assert.throws(() => resolveVideoUsage({ references: [{ kind: "Video" }, { kind: "Audio" }], r2vSupports: { video: true } }), /补首帧或参考图/);
    });
});
