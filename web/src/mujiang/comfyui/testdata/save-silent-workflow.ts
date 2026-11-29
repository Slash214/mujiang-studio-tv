// Invoked by the Go settings integration test against its isolated HTTP router.
import assert from "node:assert/strict";

import { configureApiRuntime } from "@/services/api/request";
import { getLocalModelConfig } from "@/services/api/workspace";
import { hydrateModelConfig } from "@/services/model-config-repository";
import { useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { emptyComfyUISettings, type ComfyUISettings } from "../contract";
import { useComfyUISettingsStore } from "../settings-store";

const endpoint = new URL(process.argv[2]!);
assert.equal(endpoint.hostname, "127.0.0.1");
configureApiRuntime(new URL("/api", endpoint).href);
await hydrateModelConfig();

const model = "T2V-文生视频";
const settings: ComfyUISettings = {
    ...emptyComfyUISettings(),
    enabled: true, baseUrl: "http://fixture.invalid",
    workflows: [{
        workflowId: model, usageSlot: "video_t2v", workflowJson: {
            save: { class_type: "SaveVideo", inputs: { video: ["v", 0] } },
            v: { class_type: "CreateVideo", inputs: {} },
        },
    }],
};

function audioCapability(config: AiConfig) {
    const channel = config.channels.find((item) => item.id === "mujiang-comfyui");
    return channel?.modelProfiles?.find((profile) => profile.model === model)?.capabilityConfig?.video?.generateAudio;
}

for (let save = 0; save < 2; save++) {
    await useComfyUISettingsStore.getState().save(settings);
    const silent = { supported: false, default: false };
    assert.deepEqual(audioCapability(useConfigStore.getState().config), silent);
    assert.deepEqual(audioCapability((await getLocalModelConfig()).config), silent);
}
