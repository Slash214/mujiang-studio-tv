<<<<<<< HEAD
import { ART_CRITIQUE_PLUGIN_ID } from "@/lib/art-critique/contracts";
import { EAGLE_PLUGIN_ID } from "@/lib/plugins/builtin/eagle";
import { PROMPT_OPTIMIZER_PLUGIN_ID } from "@/lib/plugins/builtin/prompt-optimizer";
import { COMFYUI_LOCAL_PLUGIN_ID, RUNNINGHUB_PLUGIN_ID } from "@/lib/plugins/builtin/workflows";

import { EDITOR_SHELL_PLUGIN_ID } from "./builtin/editor/editor-shell";

=======
>>>>>>> upstream/main
/**
 * Built-in official applications whose policy stays hardcoded in Go (`officialApplicationPolicies`).
 * Migrated community plugins (`eagle-asset-connector`, `prompt-optimizer`, `ai-art-critique`, `media-conversion`)
 * are distributed via `beeftv-plugins` and installed on demand as user-managed packages.
 */
<<<<<<< HEAD
export const OFFICIAL_APPLICATION_PLUGIN_IDS = [
    RUNNINGHUB_PLUGIN_ID,
    COMFYUI_LOCAL_PLUGIN_ID,
    EAGLE_PLUGIN_ID,
    PROMPT_OPTIMIZER_PLUGIN_ID,
    ART_CRITIQUE_PLUGIN_ID,
    EDITOR_SHELL_PLUGIN_ID,
] as const;
=======
export const OFFICIAL_APPLICATION_PLUGIN_IDS = [] as const;
>>>>>>> upstream/main

export const BUILTIN_APPLICATION_PLUGIN_IDS = new Set<string>(OFFICIAL_APPLICATION_PLUGIN_IDS);

export function isOfficialApplicationPluginId(pluginId: string): boolean {
    return BUILTIN_APPLICATION_PLUGIN_IDS.has(pluginId.trim());
}
