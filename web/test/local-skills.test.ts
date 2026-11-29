import { expect, test } from "bun:test";
import { settingsPath } from "../src/lib/settings-navigation";
import { isConfigSection } from "../src/pages/settings";
import { agentAssistantFailureText } from "../src/services/api/agent-assistant";
import { isAssistantSettingsUnavailableError } from "../src/services/api/assistant-settings";
import { ApiError } from "../src/services/api/request";

async function source(path: string) {
    return Bun.file(new URL(path, import.meta.url)).text();
}

test("implemented skill route is discoverable while reference experiments remain hidden", async () => {
    const [router, sidebar] = await Promise.all([
        source("../src/router.tsx"),
        source("../src/components/layout/workspace-sidebar-nav.tsx"),
    ]);
    expect(router).toContain('{ path: "/skill", element: <Navigate to="/skills" replace /> }');
    expect(router).toContain('{ path: "/skills", element: deferred(<SkillsPage />) }');
    expect(router).not.toContain("SkillsReferencePage");
    expect(sidebar).toContain('toolItem("skills", "/skills")');
    expect(isConfigSection("assistant")).toBe(false);
    expect(isConfigSection("channels")).toBe(true);
    expect(isConfigSection("storage")).toBe(true);
    expect(settingsPath("models", true)).toBe("/settings?section=models&continue=1");
});

test("assistant settings distinguish unavailable client sessions from retryable load errors", () => {
    expect(isAssistantSettingsUnavailableError(new Error(agentAssistantFailureText("forbidden")))).toBe(true);
    expect(isAssistantSettingsUnavailableError(new ApiError("禁止访问", { status: 403 }))).toBe(true);
    expect(isAssistantSettingsUnavailableError(new ApiError("只读客户端", { status: 200, reason: "read_only_client" }))).toBe(true);
    expect(isAssistantSettingsUnavailableError(new ApiError("服务异常", { status: 500 }))).toBe(false);
    expect(isAssistantSettingsUnavailableError(new Error("网络断开"))).toBe(false);
});
