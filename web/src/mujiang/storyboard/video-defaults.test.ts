import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { defaultComfyUIVideoOption, resolveStoryboardVideoModel, storyboardVideoSettings, storyboardVideoSecondsPatch } from "@/mujiang/storyboard/video-defaults";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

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
