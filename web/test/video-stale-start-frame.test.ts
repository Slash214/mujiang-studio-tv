import { expect, test } from "bun:test";

import { buildNodeGenerationContext } from "../src/components/canvas/canvas-node-generation";
import { buildVideoGenerationMetadata, staleVideoFramePatch } from "../src/lib/canvas/canvas-project-generation-metadata";
import { storyboardVideoNodePatch } from "../src/mujiang/storyboard/video-defaults";
import { createStoryboardRow } from "../src/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type CanvasNodeMetadata, type StoryboardRow } from "../src/types/canvas";
import type { ReferenceImage } from "../src/types/image";

const IV2 = "mujiang-comfyui::iv2";

function node(id: string, type: CanvasNodeType, metadata: CanvasNodeMetadata = {}): CanvasNodeData {
    return { id, type, title: id, position: { x: 0, y: 0 }, width: 320, height: 240, metadata };
}

const image = (id: string): ReferenceImage => ({ id, name: `${id}.png`, type: "image/png", dataUrl: "", storageKey: `resource:${id}` });

const row: StoryboardRow = {
    ...createStoryboardRow(1),
    id: "row-1",
    videoModel: IV2,
    imageNodeId: "shot-frame",
    videoNodeId: "video",
    characters: [{ characterName: "林恩", characterAssetId: "lynn", characterImageNodeId: "character-sheet" }],
};
const staleVideo = node("video", CanvasNodeType.Video, { model: IV2, videoEditOperation: "image_to_video", videoStartFrameNodeId: "character-sheet" });
const sheet = node("character-sheet", CanvasNodeType.Image, { content: "https://example.com/sheet.png", storageKey: "resource:character-sheet", workflowKind: "character", characterAssetId: "lynn" });
const shotFrame = node("shot-frame", CanvasNodeType.Image, { content: "https://example.com/shot.png", storageKey: "resource:shot-frame", workflowKind: "shot" });

test("旧 IV2 节点残留三视图首帧：重新同步分镜时改用本行分镜图", () => {
    expect(storyboardVideoNodePatch(staleVideo, row).videoStartFrameNodeId).toBe("shot-frame");
    // 三视图没登记在行里时，靠画布节点识别出它是角色卡。
    const unbound = { ...row, characters: [] };
    expect(storyboardVideoNodePatch(staleVideo, unbound, { nodes: [sheet, shotFrame, staleVideo] }).videoStartFrameNodeId).toBe("shot-frame");
    // 残留首帧指向已删除的节点，同样回退到分镜图。
    const deleted = node("video", CanvasNodeType.Video, { model: IV2, videoStartFrameNodeId: "gone" });
    expect(storyboardVideoNodePatch(deleted, row, { nodes: [shotFrame, deleted] }).videoStartFrameNodeId).toBe("shot-frame");
    // 用户明确选的其他图保留。
    const picked = node("picked", CanvasNodeType.Image, { content: "https://example.com/picked.png" });
    const chosen = node("video", CanvasNodeType.Video, { model: IV2, videoStartFrameNodeId: "picked" });
    expect(storyboardVideoNodePatch(chosen, row, { nodes: [picked, shotFrame, chosen] }).videoStartFrameNodeId).toBe("picked");
});

test("生成时残留首帧是三视图：expected shot-frame，不发 character-sheet", () => {
    // 三视图是行里登记的普通图片节点（Codex 复现用例），不是角色卡。
    const sheet = node("character-sheet", CanvasNodeType.Image, { content: "https://example.com/sheet.png", storageKey: "resource:character-sheet" });
    const script = node("script", CanvasNodeType.Script, { storyboard: { rows: [row], visibleColumns: [], referenceNodeIds: [] } });
    const connections: CanvasConnection[] = [
        { id: "out", fromNodeId: script.id, toNodeId: staleVideo.id, relation: "storyboard-output", storyboardRowId: row.id },
        { id: "sheet", fromNodeId: sheet.id, toNodeId: staleVideo.id },
        { id: "frame", fromNodeId: shotFrame.id, toNodeId: staleVideo.id },
    ];
    const context = buildNodeGenerationContext(staleVideo.id, [script, staleVideo, sheet, shotFrame], connections, "林恩推门", [], false, { preserveMediaBindings: true });
    const metadata = buildVideoGenerationMetadata(staleVideo, context);
    expect(metadata.videoStartFrameNodeId).toBe("shot-frame");
    expect(staleVideoFramePatch(staleVideo.metadata, metadata)).toEqual({ videoStartFrameNodeId: "shot-frame" });
});

test("残留首帧已不在当前参考里：改用本行分镜图，不报“首帧未连接”", () => {
    const video = node("video", CanvasNodeType.Video, { videoEditOperation: "image_to_video", videoStartFrameNodeId: "gone" });
    const metadata = buildVideoGenerationMetadata(video, {
        referenceImages: [image("shot-frame")], storyboardFrameNodeId: "shot-frame", referenceVideos: [], referenceAudios: [],
    });
    expect(metadata.videoStartFrameNodeId).toBe("shot-frame");
});

test("全能参考模式下残留的首尾帧从节点上清掉", () => {
    const video = node("video", CanvasNodeType.Video, { videoEditOperation: "reference_to_video", videoStartFrameNodeId: "scene", videoEndFrameNodeId: "card" });
    const metadata = buildVideoGenerationMetadata(video, { referenceImages: [image("card"), image("scene")], referenceVideos: [], referenceAudios: [] });
    expect(staleVideoFramePatch(video.metadata, metadata)).toEqual({ videoStartFrameNodeId: undefined, videoEndFrameNodeId: undefined });
    // 首帧仍然有效时不改节点。
    const valid = node("video", CanvasNodeType.Video, { videoEditOperation: "image_to_video", videoStartFrameNodeId: "scene" });
    expect(staleVideoFramePatch(valid.metadata, buildVideoGenerationMetadata(valid, { referenceImages: [image("scene")], referenceVideos: [], referenceAudios: [] }))).toBeUndefined();
});
