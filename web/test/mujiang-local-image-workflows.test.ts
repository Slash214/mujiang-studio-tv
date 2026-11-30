import { buildNodeGenerationContext } from "../src/components/canvas/canvas-node-generation";
import { resolvedCanvasGenerationRequirements } from "../src/lib/canvas/canvas-generation-config";
import { expect, test } from "bun:test";
import { createStoryboardRow } from "../src/lib/canvas/canvas-project-domain";
import { defaultConfig } from "../src/stores/use-config-store";
import { pluginModelId } from "../src/mujiang/comfyui/contract";
import { imageWorkflows, localImageSize, storyboardImageSettings } from "../src/mujiang/comfyui/image-workflows";

test("项目竖屏覆盖旧镜头的方形尺寸，逐镜横屏可以覆盖项目", () => {
    for (const workflow of imageWorkflows) {
        const model = pluginModelId(workflow.workflowId);
        const row = { ...createStoryboardRow(1), imageModel: model };
        const project = { aspectRatio: "9:16" };
        expect(storyboardImageSettings(row, { size: "1:1" }, defaultConfig, project).size).toBe("1440x2560");
        expect(storyboardImageSettings({ ...row, imageAspectRatio: "16:9" }, {}, defaultConfig, project).size).toBe("2560x1440");
        expect(localImageSize(workflow.workflowId, "2688x1536")).toBe("2688x1536");
    }
});

test("非本地模型同样优先采用项目画幅", () => {
    const row = { ...createStoryboardRow(1), imageModel: "project-image" };
    const result = storyboardImageSettings(row, { size: "1:1" }, defaultConfig, { aspectRatio: "9:16" });
    expect(["9:16", "1440x2560"]).toContain(result.size!);
});

test("已绑定角色和图片的分镜在文生图时只发送提示词，编辑模型保留输入要求", () => {
    const input = { textCount: 1, imageCount: 2, characterCount: 1, videoCount: 0, audioCount: 0 };
    for (const workflow of imageWorkflows) {
        const imageModel = pluginModelId(workflow.workflowId);
        const summary = resolvedCanvasGenerationRequirements({ ...defaultConfig, imageModel }, undefined, "image", input).input;
        expect(summary?.imageCount).toBe(workflow.usageSlot === "image_edit" ? 2 : 0);
        expect(summary?.characterCount).toBe(workflow.usageSlot === "image_edit" ? 1 : 0);
    }
    const prompt = "镜头中的主人公走下台阶";
    const context = buildNodeGenerationContext("shot", [], [], prompt, [], false, { textOnlyImage: true });
    expect(context.prompt).toBe(prompt);
    expect(context.referenceImages).toEqual([]);
    expect(context.characterReferences).toEqual([]);
});
