import assert from "node:assert/strict";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { resolveModelVideoBooleanOptions } from "@/lib/model-selection";
import { prepareBackendGenerationTask } from "@/services/api/generation-task";
import { normalizeConfigSnapshot } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";

const stored = JSON.parse(await Bun.stdin.text());
const channel = stored.channels.find((item) => item.id === "mujiang-comfyui");
const model = channel.id + "::" + channel.models[0];
// Opposite global preference proves the new node uses the channel profile.
const config = normalizeConfigSnapshot({config: { ...stored, videoModel: model, videoGenerateAudio: "false" }}).config;
assert.equal(resolveModelVideoBooleanOptions(config, model).videoGenerateAudio, "true");
const requests = [];
for (const explicit of [undefined, "false"]) {
    const node = createCanvasNode(CanvasNodeType.Video, { x: 0, y: 0 }, {
        workflowKind: "shot", generationMode: "video", ...(explicit && { generateAudio: explicit }),
    });
    const task = await prepareBackendGenerationTask({
        mode: "video", prompt: "audio fixture", config: buildGenerationConfig(config, node, "video"),
    });
    assert.equal(task.input.config.videoGenerateAudio, explicit ?? "true");
    requests.push(task);
}
process.stdout.write(JSON.stringify(requests));
