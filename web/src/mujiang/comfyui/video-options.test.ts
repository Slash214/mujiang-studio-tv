import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { H3_ALLROUND_WORKFLOW_ID, MVP_VIDEO_WORKFLOWS } from "./contract";
import { nodeDuration, nodeDurationPatch } from "./video-options";

const presets = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../plugins/mujiang-comfyui/presets.json"), "utf8")) as {
    durations: { frames: number; seconds: number }[];
    resolutions: { id: string; width: number; height: number }[];
    workflows: { id: string; usageSlot: string }[];
};

describe("H3 video options", () => {
    test("selected frames override seconds and preserve options in both namespaces", () => {
        const metadata = { seconds: "8", providerOptions: { other: { quality: 2 }, "mujiang-comfyui": { seed: 5, frames: 192 } } };
        const tier = presets.durations[1]!;
        const patch = nodeDurationPatch(metadata, tier);
        assert.deepEqual(patch.providerOptions, { other: { quality: 2 }, "mujiang-comfyui": { seed: 5, frames: tier.frames } });
        assert.equal(patch.seconds, String(tier.seconds));
        assert.equal(nodeDuration(patch, "8", presets), tier);
        assert.equal(tier.seconds.toFixed(2), "5.88");
    });

    test("without a frame selection use the plugin's ceiling and clamp", () => {
        assert.equal(nodeDuration(undefined, "3", presets)?.seconds.toFixed(2), "5.17");
        assert.equal(nodeDuration(undefined, "6", presets)?.seconds.toFixed(2), "6.58");
        assert.equal(nodeDuration(undefined, "20", presets)?.seconds.toFixed(2), "15.08");
    });

    test("default slots and the bundled H3 workflow cover the installed presets", () => {
        assert.deepEqual(
            [...MVP_VIDEO_WORKFLOWS, { usageSlot: "video_i2v", workflowId: H3_ALLROUND_WORKFLOW_ID }],
            presets.workflows.filter(item => item.usageSlot.startsWith("video_")).map((item) => ({ usageSlot: item.usageSlot, workflowId: item.id })),
        );
    });
});
