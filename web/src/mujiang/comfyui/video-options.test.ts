import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { MVP_VIDEO_WORKFLOWS } from "./contract";
import { H3_DURATION_SECONDS, H3_OUTPUT_SIZES, H3_RESOLUTIONS, ceilH3Duration, h3ResolutionLabel } from "./video-options";

const presets = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../../plugins/mujiang-comfyui/presets.json"), "utf8")) as {
    durations: { frames: number; seconds: number }[];
    resolutions: { id: string }[];
    workflows: { id: string; usageSlot: string }[];
};

function displaySeconds(seconds: number) {
    const hundredths = Math.round(seconds * 100);
    const whole = Math.floor(hundredths / 100);
    const fraction = hundredths % 100;
    return `${whole}.${String(fraction).padStart(2, "0")}`;
}

describe("H3 video options", () => {
    test("duration tiers match presets.json at two decimal places", () => {
        assert.deepEqual(H3_DURATION_SECONDS, presets.durations.map((entry) => displaySeconds(entry.seconds)));
        assert.equal(H3_DURATION_SECONDS[0], "5.17");
        assert.equal(H3_DURATION_SECONDS[1], "5.88");
        assert.equal(H3_DURATION_SECONDS[2], "6.58");
        assert.equal(H3_DURATION_SECONDS[H3_DURATION_SECONDS.length - 1], "15.08");
    });

    test("seconds round up into the next legal tier", () => {
        assert.equal(ceilH3Duration(3), "5.17");
        assert.equal(ceilH3Duration(6), "6.58");
        assert.equal(ceilH3Duration(6.5), "6.58");
        assert.equal(ceilH3Duration(20), "15.08");
    });

    test("resolutions use the plugin standard output sizes", () => {
        assert.deepEqual(H3_OUTPUT_SIZES.map((item) => ({ id: item.id, width: item.width, height: item.height })), presets.resolutions);
        assert.deepEqual(H3_RESOLUTIONS, ["720p", "1080p"]);
        assert.equal(h3ResolutionLabel("720p"), "1280×720");
        assert.equal(h3ResolutionLabel("1080p"), "1920×1080");
    });

    test("default panel uses the three preset workflows", () => {
        assert.deepEqual(
            MVP_VIDEO_WORKFLOWS.map((item) => ({ usageSlot: item.usageSlot, workflowId: item.workflowId })),
            presets.workflows.map((item) => ({ usageSlot: item.usageSlot, workflowId: item.id })),
        );
    });
});
