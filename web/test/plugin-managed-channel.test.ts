import { applyFetchedChannelModelCatalog } from "../src/lib/channel-model-catalog";
import { mergeSavedServiceChannel } from "../src/lib/model-service-presets";
import { createModelChannel, defaultConfig } from "../src/stores/use-config-store";
import { expect, test } from "bun:test";
import { isPluginManagedChannel } from "../src/pages/settings/channel-settings-pane";

test("the two plugin-owned channel IDs are protected independently of plugin availability", () => {
    expect(isPluginManagedChannel("mujiang-comfyui")).toBe(true);
    expect(isPluginManagedChannel("mujiang-elevenlabs")).toBe(true);
    expect(isPluginManagedChannel("my-elevenlabs")).toBe(false);
    expect(isPluginManagedChannel("custom")).toBe(false);
});


test("plugin registration remains authoritative across a stale form, bulk refresh and plugin removal", () => {
    const current = createModelChannel({
        id: "external-provider", ownerPluginId: "custom.plugin", name: "plugin",
        apiKey: "mock-retained", models: ["speech-v2"],
        modelProfiles: [{ model: "speech-v2", protocol: "custom-tts", capability: "audio", authType: "header" }],
    });
    const latest = { ...defaultConfig, channels: [current] };
    const draft = { ...current, apiKey: "", enabled: false, name: "stale", models: [], modelProfiles: [] };
    const { mergedChannel } = mergeSavedServiceChannel(latest, draft);
    expect(mergedChannel).toEqual({ ...current, enabled: false });
    expect(applyFetchedChannelModelCatalog(mergedChannel, { models: ["image"], catalog: [{ id: "image" }] })).toBe(mergedChannel);
    expect(() => mergeSavedServiceChannel({ ...latest, channels: [] }, draft)).toThrow("插件渠道已关闭");
});
