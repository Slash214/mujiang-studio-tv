import { expect, spyOn, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { buildNodeGenerationContext, compileNodeGenerationReferences, hydrateNodeGenerationContext } from "../src/components/canvas/canvas-node-generation";
import { CanvasNodePromptVideoToolsSection } from "../src/components/canvas/canvas-node-prompt-sections";
import { buildVideoGenerationMetadata, generationReferenceUrls } from "../src/lib/canvas/canvas-project-generation-metadata";
import * as projects from "../src/services/api/projects";
import type { AiConfig } from "../src/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata } from "../src/types/canvas";
import type { ReferenceImage } from "../src/types/image";

const omniConfig = { model: "native::seedance-2.0", videoEditOperation: "reference_to_video", channels: [{ id: "native", models: ["seedance-2.0"], modelProfiles: [{ model: "seedance-2.0", protocol: "volcengine-ark-video" }] }] } as AiConfig;

function node(id: string, type: CanvasNodeType, metadata: CanvasNodeMetadata = {}): CanvasNodeData {
    return { id, type, title: id, position: { x: 0, y: 0 }, width: 320, height: 240, metadata };
}

const image = (id: string): ReferenceImage => ({ id, name: `${id}.png`, type: "image/png", dataUrl: "", storageKey: `resource:${id}` });

test("参考图按连线顺序发送：角色卡不再被排到普通图后面", async () => {
    const video = node("video", CanvasNodeType.Video, { videoEditOperation: "reference_to_video" });
    const interrogator = node("card-interrogator", CanvasNodeType.Text, { workflowKind: "character", characterAssetId: "interrogator" });
    const lynn = node("card-lynn", CanvasNodeType.Text, { workflowKind: "character", characterAssetId: "lynn" });
    const scene = node("scene", CanvasNodeType.Image, { content: "https://example.com/scene.png", storageKey: "resource:scene" });
    const connections: CanvasConnection[] = [interrogator, lynn, scene].map(source => ({ id: `edge-${source.id}`, fromNodeId: source.id, toNodeId: video.id }));
    const character = spyOn(projects, "getProjectCharacter").mockImplementation(async (_projectId, assetId) => ({
        asset: { id: assetId, title: assetId === "lynn" ? "林恩" : "审讯官" },
        character: { versionId: "v1", definition: {}, representations: [{ id: `${assetId}-sheet`, resourceId: `${assetId}-sheet`, role: "turnaround_sheet" }] },
    } as Awaited<ReturnType<typeof projects.getProjectCharacter>>));
    try {
        const built = buildNodeGenerationContext(video.id, [video, interrogator, lynn, scene], connections, "林恩特写", [], false, { preserveMediaBindings: true });
        const hydrated = compileNodeGenerationReferences(
            await hydrateNodeGenerationContext(built, "canvas", "project", "video", false, false, { maxImages: 9, maxVideos: 3, maxAudios: 3 }),
            omniConfig,
            "reference_to_video",
        );
        // 参考栏编号 1 审讯官、2 林恩、3 场景图 = 发送顺序 = metadata.references 顺序。
        expect(hydrated.referenceImages.map(item => item.storageKey)).toEqual(["resource:interrogator-sheet", "resource:lynn-sheet", "resource:scene"]);
        expect(generationReferenceUrls(hydrated)).toEqual(["resource:interrogator-sheet", "resource:lynn-sheet", "resource:scene"]);
        // 提示词里的图片编号取自最终发送数组。
        expect(hydrated.prompt).toContain("@角色1 与「审讯官」指同一角色。该角色外观参考 @图片1");
        expect(hydrated.prompt).toContain("@角色2 与「林恩」指同一角色。该角色外观参考 @图片2");
    } finally {
        character.mockRestore();
    }
});

test("角色卡夹在普通图中间时，补充视图跟着各自角色卡", async () => {
    const character = spyOn(projects, "getProjectCharacter").mockImplementation(async (_projectId, assetId) => ({
        asset: { id: assetId, title: assetId },
        character: { versionId: "v1", definition: {}, representations: [
            { id: `${assetId}-front`, resourceId: `${assetId}-front`, role: "front" },
            { id: `${assetId}-side`, resourceId: `${assetId}-side`, role: "side" },
        ] },
    } as Awaited<ReturnType<typeof projects.getProjectCharacter>>));
    try {
        const hydrated = await hydrateNodeGenerationContext({
            prompt: "", referenceImages: [image("scene"), image("prop")], referenceVideos: [], referenceAudios: [],
            characterReferences: [{ nodeId: "card-a", assetId: "a" }],
            referenceInputOrder: ["scene", "card-a", "prop"],
            resolvedCharacterVersions: [], resolvedCharacterVoices: [], textCount: 0, imageCount: 2, videoCount: 0, audioCount: 0,
        }, "canvas", "project", "video", false, false, { maxImages: 9, maxVideos: 3, maxAudios: 3 });
        expect(hydrated.referenceImages.map(item => item.storageKey)).toEqual(["resource:scene", "resource:a-front", "resource:a-side", "resource:prop"]);
        expect(hydrated.characterReferenceBindings?.[0]?.imageIds).toEqual(["character-reference-1", "character-reference-2"]);
    } finally {
        character.mockRestore();
    }
});

test("全能参考模式不带首帧：即使节点存过首帧，也不发 videoStartFrameNodeId", () => {
    const video = node("video", CanvasNodeType.Video, { videoEditOperation: "reference_to_video", videoStartFrameNodeId: "scene" });
    const metadata = buildVideoGenerationMetadata(video, { referenceImages: [image("card-a"), image("card-b"), image("scene")], referenceVideos: [], referenceAudios: [] });
    expect(metadata.videoEditOperation).toBe("reference_to_video");
    expect(metadata.videoStartFrameNodeId).toBeUndefined();
    expect(metadata.videoEndFrameNodeId).toBeUndefined();
});

test("分镜参考资产不会被默认当首帧，首帧取本行分镜图", () => {
    const video = node("video", CanvasNodeType.Video, { videoEditOperation: "image_to_video" });
    const metadata = buildVideoGenerationMetadata(video, {
        referenceImages: [image("turnaround-sheet"), image("shot-1-storyboard")],
        storyboardReferenceOnlyIds: ["turnaround-sheet"],
        referenceVideos: [], referenceAudios: [],
    });
    expect(metadata.videoStartFrameNodeId).toBe("shot-1-storyboard");
    expect(metadata.videoEndFrameNodeId).toBeUndefined();
});

test("全能参考模式下不显示首帧选择", () => {
    const props = {
        node: node("video", CanvasNodeType.Video, { videoStartFrameNodeId: "scene" }),
        middleFrameSupported: true,
        endFrameSupported: true,
        referenceOrderSupported: false,
        videoFrameOptions: [{ nodeId: "scene", label: "图片1", title: "场景" }],
        videoReferenceInputs: [],
        onConfigChange: () => undefined,
    };
    expect(renderToStaticMarkup(<CanvasNodePromptVideoToolsSection {...props} />)).toContain("首帧");
    expect(renderToStaticMarkup(<CanvasNodePromptVideoToolsSection {...props} framesHidden />)).not.toContain("首帧");
});
