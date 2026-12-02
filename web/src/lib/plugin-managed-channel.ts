import type { ModelChannel } from "@/stores/use-config-store";

export const COMFYUI_PLUGIN_CHANNEL_ID = "mujiang-comfyui";
export const ELEVENLABS_PLUGIN_CHANNEL_ID = "mujiang-elevenlabs";

export function isPluginManagedChannel(channel: Pick<ModelChannel, "id" | "ownerPluginId"> | string): boolean {
    const id = typeof channel === "string" ? channel : channel.id;
    return (typeof channel !== "string" && Boolean(channel.ownerPluginId)) || id === COMFYUI_PLUGIN_CHANNEL_ID || id === ELEVENLABS_PLUGIN_CHANNEL_ID;
}

// Plugin synchronization can change the catalog while the credential dialog is open.
export function updatePluginChannelAccess(current: ModelChannel, change: Pick<ModelChannel, "apiKey" | "enabled">): ModelChannel {
    const replacement = change.apiKey.trim();
    return { ...current, ...(replacement ? { apiKey: replacement } : {}), enabled: change.enabled };
}
