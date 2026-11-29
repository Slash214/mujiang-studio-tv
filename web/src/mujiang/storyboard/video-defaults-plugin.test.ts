import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { defaultComfyUIVideoOption, resolveStoryboardVideoModel } from "@/mujiang/storyboard/video-defaults";
import { defaultConfig, type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

function workflow(id: string, usageSlot: string) {
    return { workflowId: id, title: id, kind: "workflow", capability: "video", usageSlot, workflowJson: { "1": { class_type: "SaveVideo", inputs: {} } } };
}

function routeBConfig(enabled = true): AiConfig {
    return {
        ...defaultConfig,
        model: "local-gpt::gpt-6-luna",
        textModel: "local-gpt::gpt-6-luna",
        videoModel: "",
        comfyUI: {
            enabled,
            baseUrl: "http://127.0.0.1:8188",
            capability: "video",
            workflowId: "iv2",
            workflows: [workflow("t2v", "video_t2v"), workflow("iv2", "video_i2v")],
            defaultWorkflows: { video_t2v: "t2v", video_i2v: "iv2" },
        },
    } as AiConfig;
}

const TEXT_MODEL = "local-gpt::gpt-6-luna";

describe("路线 B 分镜视频模型", () => {
    test("有参考图或图生视频操作时默认 IV2 插件模型", () => {
        const config = routeBConfig();
        assert.equal(defaultComfyUIVideoOption(config, { referenceImageCount: 1 }), "mujiang-comfyui::iv2");
        assert.equal(defaultComfyUIVideoOption(config, { videoEditOperation: "image_to_video" }), "mujiang-comfyui::iv2");
    });

    test("没有参考时默认文生视频插件模型", () => {
        assert.equal(defaultComfyUIVideoOption(routeBConfig(), {}), "mujiang-comfyui::t2v");
    });

    test("ComfyUI 未启用时没有默认视频工作流", () => {
        assert.equal(defaultComfyUIVideoOption(routeBConfig(false), { referenceImageCount: 1 }), "");
    });

    test("节点自己的插件模型优先", () => {
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: "mujiang-comfyui::iv2" });
        assert.equal(resolveStoryboardVideoModel(routeBConfig(), node), "mujiang-comfyui::iv2");
    });

    test("videoModel 为空时落到文生视频插件模型，不退回文本模型", () => {
        const model = resolveStoryboardVideoModel(routeBConfig(), undefined);
        assert.equal(model, "mujiang-comfyui::t2v");
        assert.notEqual(model, TEXT_MODEL);
    });

    test("节点存的是文本模型时改用插件默认视频模型", () => {
        const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, { model: TEXT_MODEL });
        const model = resolveStoryboardVideoModel(routeBConfig(), node);
        assert.notEqual(model, TEXT_MODEL);
        assert.equal(model, "mujiang-comfyui::t2v");
    });
});
