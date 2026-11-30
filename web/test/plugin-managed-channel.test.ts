import { expect, test } from "bun:test";
import { isPluginManagedChannel } from "../src/pages/settings/channel-settings-pane";

test("the two plugin-owned channel IDs are protected independently of plugin availability", () => {
    expect(isPluginManagedChannel("mujiang-comfyui")).toBe(true);
    expect(isPluginManagedChannel("mujiang-elevenlabs")).toBe(true);
    expect(isPluginManagedChannel("my-elevenlabs")).toBe(false);
    expect(isPluginManagedChannel("custom")).toBe(false);
});
