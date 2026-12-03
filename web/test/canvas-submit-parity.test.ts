import { expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { buildNodeGenerationContext, compileNodeGenerationReferences, hydrateCanvasSubmissionContext } from "../src/components/canvas/canvas-node-generation";
import { buildVideoGenerationMetadata, generationReferenceUrls } from "../src/lib/canvas/canvas-project-generation-metadata";
import { prepareBackendGenerationTask } from "../src/services/api/generation-task";
import * as projects from "../src/services/api/projects";
import type { AiConfig } from "../src/stores/use-config-store";
import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "../src/types/canvas";

function node(id: string, type: CanvasNodeType, metadata: CanvasNodeMetadata): CanvasNodeData {
    return { id, type, title: id, position: { x: 0, y: 0 }, width: 300, height: 200, metadata };
}

test("video composer requests match the submit integration fixture field by field", async () => {
    const config = { model: "native::fasth3-omni-r2v-8step", count: "1", size: "16:9", videoSeconds: "5", channels: [{ id: "native", models: ["fasth3-omni-r2v-8step"], modelProfiles: [{ model: "fasth3-omni-r2v-8step", protocol: "mujiang-comfyui", defaultOptions: { qualityMode: "fast480", seed: 3 }, capability: "video", capabilityConfig: { version: 1, video: { ratios: ["16:9"], resolutions: ["720"], operations: ["reference_to_video"], references: { maxImages: 9, maxVideos: 3, maxAudios: 3 } } } }] }] } as AiConfig;
    const scene = node("scene", CanvasNodeType.Image, { storageKey: "resource:scene" });
    const card = node("card", CanvasNodeType.Text, { characterAssetId: "actor", workflowKind: "character" });
    const speech = node("speech", CanvasNodeType.Audio, { storageKey: "resource:speech", content: "/api/resources/speech/file", durationMs: 1200 });
    const targets = ["silent", "speaking"].map(id => node(id, CanvasNodeType.Video, { prompt: id, model: config.model, videoEditOperation: "reference_to_video", providerOptions: { "mujiang-comfyui": { seed: 12 } } }));
    const nodes = [scene, card, speech, ...targets];
    const connections = targets.flatMap(target => (target.id === "silent" ? [card, scene] : [scene, card, speech]).map(source => ({ id: source.id + target.id, fromNodeId: source.id, toNodeId: target.id })));
    const character = spyOn(projects, "getProjectCharacter").mockResolvedValue({
        asset: { id: "actor", title: "演员" }, character: { versionId: "v1", definition: {}, voice: { profile: { voiceKey: "actor-voice", sampleResourceId: "voice-sample" } }, representations: [{ id: "sheet", resourceId: "sheet", role: "turnaround_sheet" }] }
    } as Awaited<ReturnType<typeof projects.getProjectCharacter>>);
    try {
        const result: Record<string, unknown> = {};
        for (const target of targets) {
            const base = buildNodeGenerationContext(target.id, nodes, connections, target.id, [], true, { preserveMediaBindings: true });
            const ctx = compileNodeGenerationReferences(await hydrateCanvasSubmissionContext(base, "canvas", "project", "video", false, { maxImages: 9, maxVideos: 3, maxAudios: 3 }), config, "reference_to_video");
            const metadata = buildVideoGenerationMetadata(target, ctx, config);
            const task = await prepareBackendGenerationTask({ mode: "video", config: { ...config, vquality: "720", videoSeconds: target.id === "silent" ? "8" : "6" }, prompt: ctx.prompt, referenceImages: ctx.referenceImages, referenceVideos: ctx.referenceVideos, referenceAudios: ctx.referenceAudios, metadata });
            result[target.id] = { input: task.input, references: generationReferenceUrls(ctx) };
        }
        const fixture = new URL("../../backend/internal/app/testdata/canvas-video-ui-requests.json", import.meta.url);
        expect(JSON.parse(JSON.stringify(result))).toEqual(JSON.parse(readFileSync(fixture, "utf8")));
    } finally { character.mockRestore(); }
});
