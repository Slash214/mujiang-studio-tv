import {continuityPlan} from "./continuity";
import {continuityModel} from "./continuity-model";
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { defaultComfyUIVideoOption, resolveStoryboardVideoModel, storyboardVideoNodePatch, storyboardVideoSettings, storyboardVideoSecondsPatch } from "@/mujiang/storyboard/video-defaults";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

import { applyComfyChannel } from "../comfyui/channel";
import { H3_ALLROUND_WORKFLOW_ID, pluginModelId, readComfyUISettings } from "../comfyui/contract";
import { buildVideoGenerationMetadata } from "@/lib/canvas/canvas-project-generation";
import { buildCanvasGenerationRequirements, buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { buildConfirmedGenerationConfig } from "@/pages/canvas/canvas-assistant-proposal-execution";
import { prepareBackendGenerationTask } from "@/services/api/generation-task";
import presets from "../../../../plugins/mujiang-comfyui/presets.json";

function workflow(id: string, usageSlot: string) {
    return { workflowId: id, title: id, kind: "workflow", capability: "video", usageSlot, workflowJson: { "1": { class_type: "SaveVideo", inputs: {} } } };
}

// 《既往》试用时的配置：默认视频模型为空，通用默认模型是文本模型，本机 ComfyUI 有 T2V 和 IV2 两个视频工作流。
type LegacyComfyConfig = AiConfig & {
    comfyUI: {
        enabled: boolean;
        baseUrl: string;
        capability: string;
        workflowId: string;
        workflows: ReturnType<typeof workflow>[];
        defaultWorkflows: Record<string, string>;
    };
};

function jiwangConfig(): LegacyComfyConfig {
    return {
        ...defaultConfig,
        model: "local-gpt::gpt-6-luna",
        textModel: "local-gpt::gpt-6-luna",
        videoModel: "",
        comfyUI: {
            enabled: true,
            baseUrl: "http://127.0.0.1:8188",
            capability: "video",
            workflowId: "",
            workflows: [workflow("t2v", "video_t2v"), workflow("iv2", "video_i2v")],
            defaultWorkflows: { video_t2v: "t2v", video_i2v: "iv2" },
        },
    } as LegacyComfyConfig;
}

describe("M7 分镜表批量生成视频的模型", () => {
    test("同一批次逐行使用绑定的首帧和节点模型，没有首帧时使用默认模型", () => {
        const config = { ...jiwangConfig(), videoModel: "mujiang-comfyui::t2v" };
        const row = createStoryboardRow(1, { imageNodeId: "row-frame", durationSeconds: 6 });
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { videoStartFrameNodeId: "manual-frame", seconds: "5.875" });
        assert.deepEqual(storyboardVideoSettings(config, node, row), {
            model: "mujiang-comfyui::iv2", videoStartFrameNodeId: "manual-frame", videoEditOperation: "image_to_video", seconds: "5.875",
        });
        assert.equal(storyboardVideoSettings(config, undefined, row).videoStartFrameNodeId, "row-frame");
        assert.equal(storyboardVideoSettings(config, { ...node, metadata: { model: "mine::image-video" } }, row).model, "mine::image-video");
        assert.deepEqual(storyboardVideoSettings(config, undefined, { ...row, imageNodeId: undefined }), {
            model: config.videoModel, videoStartFrameNodeId: undefined, videoEditOperation: "text_to_video", seconds: "6",
        });
    });

    test("节点已选 ComfyUI 工作流时用节点自己的工作流", () => {
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: "mujiang-comfyui::iv2" });
        assert.equal(resolveStoryboardVideoModel(jiwangConfig(), node), "mujiang-comfyui::iv2");
    });

    test("分镜行选定全能 H3 时，确认和实际生成节点使用同一模型", () => {
        const model = pluginModelId(H3_ALLROUND_WORKFLOW_ID);
        const row = createStoryboardRow(1, { videoModel: model, imageNodeId: "frame" });
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: "old::video" });
        assert.equal(storyboardVideoSettings(jiwangConfig(), node, row).model, model);
        assert.equal(storyboardVideoNodePatch(node, row).model, model);
    });

    test("默认视频模型为空时不退回通用默认模型（文本模型）", () => {
        const model = resolveStoryboardVideoModel(jiwangConfig(), undefined);
        assert.notEqual(model, "local-gpt::gpt-6-luna");
        assert.equal(model.startsWith("mujiang-comfyui::"), true);
    });

    test("没有任何视频模型时返回空串，由调用方提示去设置", () => {
        const config = { ...jiwangConfig(), comfyUI: { ...jiwangConfig().comfyUI, enabled: false } };
        assert.equal(resolveStoryboardVideoModel(config, undefined), "");
    });
});

describe("分镜预检与执行", () => {
    const base = jiwangConfig();
    const config = applyComfyChannel(base, readComfyUISettings(base));
    const t2v = pluginModelId("t2v");
    const iv2 = pluginModelId("iv2");

    test("先建视频节点再绑首帧，预检和执行都从 T2V 切到 IV2", () => {
        const row = createStoryboardRow(1, { durationSeconds: 6 });
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { workflowKind: "shot", ...storyboardVideoNodePatch(undefined, row) });
        assert.equal(node.metadata?.model, undefined);
        assert.equal(buildGenerationConfig({ ...config, videoModel: iv2 }, node, "video").model, t2v);
        for (const model of [undefined, t2v]) {
            const bound = { ...node, metadata: { ...node.metadata, model, ...storyboardVideoNodePatch(node, { ...row, imageNodeId: "frame" }) } };
            const confirmed = storyboardVideoSettings(config, bound, row).model;
            assert.equal(confirmed, iv2);
            assert.equal(buildGenerationConfig(config, bound, "video").model, iv2);
            const requirements = buildCanvasGenerationRequirements(config, bound, "video", { imageCount: 1, textCount: 0, videoCount: 0, audioCount: 0, characterCount: 0 });
            assert.equal(buildConfirmedGenerationConfig(config, bound, "video", requirements, confirmed).model, iv2);
            assert.equal(bound.metadata.videoStartFrameNodeId, "frame");
            assert.equal(bound.metadata.model, model);
        }
    });

    test("其他渠道显式模型在分镜和普通节点上输出一致", () => {
        const other = { ...config.channels[0]!, id: "other" };
        const external = { ...config, channels: [...config.channels, other] };
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: "other::t2v", videoStartFrameNodeId: "frame" });
        const ordinary = buildGenerationConfig(external, node, "video");
        assert.equal(ordinary.model, "other::t2v");
        assert.deepEqual(buildGenerationConfig(external, { ...node, metadata: { ...node.metadata, workflowKind: "shot" } }, "video"), ordinary);
    });

    test("旧节点文本模型跳过，停用插件没有默认工作流", () => {
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: base.textModel });
        assert.equal(resolveStoryboardVideoModel(config, node), t2v);
        assert.equal(defaultComfyUIVideoOption({ ...base, comfyUI: { ...base.comfyUI, enabled: false } } as AiConfig, { referenceImageCount: 1 }), "");
    });

    for (const frames of [141, 158, 362]) {
        const tier = presets.durations.find((entry) => entry.frames === frames)!;
        test(`节点 ${frames} 帧 → 请求 videoSeconds=${tier.seconds} → 导演台 ${frames} 帧`, async () => {
            const modulePath = "../../../../plugins/mujiang-comfyui/lib/presets.mjs";
            const { applyVideoPreset } = await import(modulePath);
            const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: t2v, seconds: String(tier.seconds) });
            const task = await prepareBackendGenerationTask({ mode: "video", prompt: "probe", config: buildGenerationConfig(config, node, "video") });
            assert.ok(task.input);
            const extra = task.input.config as { videoSeconds: string };
            assert.equal(extra.videoSeconds, String(tier.seconds));
            const director = { task_type: "t2v", timeline_data: '{"segments":[{}]}', total_frames: 0 };
            const graph = {
                1: { class_type: "MiniMaxH3Director", inputs: director },
                2: { class_type: "CreateVideo", inputs: { images: ["1", 0] } },
                3: { class_type: "SaveVideo", inputs: { video: ["2", 0] } },
            };
            applyVideoPreset(graph, { extra, duration: Math.floor(tier.seconds) }, { usageSlot: "video_t2v" }, ["3"]);
            assert.equal(director.total_frames, frames);
        });
    }
});

describe("M8 视频节点默认工作流与秒数", () => {
    test("上游连了首帧图时默认选图生视频工作流", () => {
        assert.equal(defaultComfyUIVideoOption(jiwangConfig(), { referenceImageCount: 1 }), "mujiang-comfyui::iv2");
        assert.equal(defaultComfyUIVideoOption(jiwangConfig(), { videoEditOperation: "image_to_video" }), "mujiang-comfyui::iv2");
    });

    test("没有参考图时仍默认文生视频", () => {
        assert.equal(defaultComfyUIVideoOption(jiwangConfig(), {}), "mujiang-comfyui::t2v");
    });

    test("绑定到分镜行的视频节点没写秒数时取行上的秒数", () => {
        const row = createStoryboardRow(1, { durationSeconds: 3 });
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, {});
        assert.deepEqual(storyboardVideoSecondsPatch(undefined, row, node), { seconds: "3" });
    });

    test("行秒数改动时，节点仍是旧行秒数就跟着改", () => {
        const previous = createStoryboardRow(1, { durationSeconds: 3 });
        const next = { ...previous, durationSeconds: 4 };
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { seconds: "3" });
        assert.deepEqual(storyboardVideoSecondsPatch(previous, next, node), { seconds: "4" });
    });

    test("用户手动改过节点秒数时不覆盖", () => {
        const previous = createStoryboardRow(1, { durationSeconds: 3 });
        const next = { ...previous, durationSeconds: 4 };
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { seconds: "5" });
        assert.deepEqual(storyboardVideoSecondsPatch(previous, next, node), {});
    });
});

describe("M9 秒数和分辨率写进 ComfyUI 工作流", () => {
    // 前端已经把 videoSeconds / vquality / size 放进任务 payload（generation-task.ts workflowProviderConfig），
    // 缺的是后端按工作流结构写进图，测试在 backend/internal/mujiang/comfyui/params_test.go。
    test.todo("字段映射面板把时长和尺寸节点标成「由画布节点控制」，不再显示成可手填的默认值");
});

describe("连续段使用本地 ComfyUI 视频渠道",()=>{
    const t2v = "T2V-文生视频", iv2 = "IV2-图生视频";
    const enabled = (ids: string[], selected?: string) => {
        const base = jiwangConfig();
        const settings = {...readComfyUISettings(base), workflows:ids.map(id => ({workflowId:id, capability:"video" as const,usageSlot:id===iv2 ? "video_i2v" as const : "video_t2v" as const}))};
        return {...applyComfyChannel(base,settings), videoModel:selected || ""};
    };
    const job = {scriptId:"script",outputIds:["node1","node2"],timeline:continuityPlan(
        [createStoryboardRow(1,{id:"1",plotDescription:"开门"}),createStoryboardRow(2,{id:"2",plotDescription:"进屋"})],["1","2"],[141,124])};
    test("仅启用 T2V 时用 T2V 承载连续段和首帧，远程默认不会参与执行",()=>{
        const config = enabled([t2v],"remote::video");
        config.channels.push({...config.channels[0]!,id:"remote",models:["video"]});
        const model = continuityModel(config);
        assert.equal(model,pluginModelId(t2v));
        const node = createCanvasNode(CanvasNodeType.Video,{x:0,y:0},{continuityJob:job,model,videoStartFrameNodeId:"frame"});
        const selected = buildGenerationConfig(config,node,"video",{capability:"video",input:{imageCount:1,textCount:1,videoCount:0,audioCount:0,characterCount:0}});
        assert.equal(selected.model,model);
        assert.deepEqual(selected.channels.map(c=>c.id),["mujiang-comfyui"]);
        const cap = selected.channels[0].modelProfiles![0].capabilityConfig?.video;
        assert.equal(cap?.references.maxImages,16);
        assert.deepEqual(cap?.operations,["image_to_video","reference_to_video"]);
        assert.equal(selected.videoSeconds,String((141+124)/24));
    });
    test("优先所选本地视频模型，失效的选项回退到首个启用模型",()=>{
        const config=enabled([t2v,iv2],pluginModelId(iv2));
        assert.equal(continuityModel(config),pluginModelId(iv2));
        assert.equal(continuityModel(config,pluginModelId(t2v)),pluginModelId(t2v));
        assert.equal(continuityModel({...config,videoModel:pluginModelId("已删除")}),pluginModelId(t2v));
    });
    test("没有启用的本地视频渠道时不向远程发送",()=>{
        const config=enabled([t2v],"remote::video");
        const disabled={...config,channels:config.channels.map(c=>({...c,enabled:false}))};
        assert.equal(continuityModel(disabled),"");
        const node=createCanvasNode(CanvasNodeType.Video,{x:0,y:0},{continuityJob:job,model:pluginModelId(t2v)});
        assert.equal(buildGenerationConfig({...config,channels:[]},node,"video").model,"");
    });
});

test("T8 旧行里的角色、场景只作参考，独立的镜头首帧保留", () => {
    const model = pluginModelId(H3_ALLROUND_WORKFLOW_ID);
    const video = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model, videoStartFrameNodeId: "card", videoEditOperation: "image_to_video" });
    const row = { ...createStoryboardRow(1), videoModel: model, assetBindings: [
        { nodeId: "card", role: "character" as const, priority: 100 },
        { nodeId: "scene", role: "environment" as const, priority: 90 },
    ] };
    assert.equal(storyboardVideoNodePatch(video, row).videoStartFrameNodeId, undefined);
    const referenceImages = ["card","scene","shot"].map(id => ({ id, name:id, type:"image/png", dataUrl:"" }));
    const context = {referenceImages, referenceVideos:[], referenceAudios:[], storyboardReferenceOnlyIds:["card","scene"]};
    for (const old of ["card", "scene", undefined]) {
        const metadata = buildVideoGenerationMetadata({ ...video, metadata:{...video.metadata, videoStartFrameNodeId:old} }, context);
        assert.equal(metadata.videoStartFrameNodeId, undefined);
        assert.equal(metadata.videoEndFrameNodeId, undefined);
        assert.equal(metadata.videoEditOperation, "reference_to_video");
    }
    const metadata = buildVideoGenerationMetadata({ ...video, metadata:{...video.metadata, videoStartFrameNodeId:"shot"} }, context);
    assert.equal(metadata.videoStartFrameNodeId, "shot");
    assert.equal(metadata.videoEditOperation, "image_to_video");
});
