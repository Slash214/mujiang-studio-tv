import { CharacterSheetSettings } from "@/mujiang/comfyui/character-sheet-settings";
import { App, Button } from "antd";
import { ArrowLeft } from "lucide-react";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";

import { isBuiltinBeefTVChannel, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { ChannelSettingsPane, channelValidationError, focusInvalidChannelField, isChannelReady } from "./channel-settings-pane";
import { ModelDefaultGrid } from "./model-default-grid";
import { GeneralSettingsPane } from "./general-settings-pane";
import DiagnosticsPanel from "./diagnostics-panel";
import { PromptPreferencesPane } from "./prompt-preferences-pane";
import { StorageSettingsPane } from "./storage-settings-pane";
import { PageHeader } from "@/components/layout/workspace-page";
// MUJIANG: 本机生成设置面板。
import { ComfyUISettingsPane } from "@/mujiang/comfyui/settings-pane";

// MUJIANG: 本机生成页签类型与路由校验。
type ConfigSectionKey = "general" | "channels" | "models" | "prompts" | "storage" | "diagnostics" | "local-gen";

export function isConfigSection(value: string | null): value is ConfigSectionKey {
    // MUJIANG: 接受本机生成页签的深链接。
    return value === "general" || value === "channels" || value === "prompts" || value === "storage" || value === "diagnostics" || value === "local-gen";
}

export default function SettingsPage() {
    const { message } = App.useApp();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const requestedSection = searchParams.get("section");
    const customChannelsEnabled = useUserStore((state) => state.features.customChannelsEnabled);
    const initialSection = isConfigSection(requestedSection) ? requestedSection : "channels";
    const [activeTab, setActiveTab] = useState<ConfigSectionKey>(initialSection === "models" ? "channels" : initialSection);
    const config = useConfigStore((state) => state.config);
    const effectiveConfig = useEffectiveConfig();
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const shouldPromptContinue = searchParams.get("continue") === "1";
    const userChannels = config.channels.filter((channel) => channel.scope !== "system" && !isBuiltinBeefTVChannel(channel));
    useLayoutEffect(() => {
        document.body.classList.add("app-user-overlays");
        return () => document.body.classList.remove("app-user-overlays");
    }, []);

    useEffect(() => {
        setActiveTab(isConfigSection(requestedSection) ? requestedSection : "channels");
    }, [requestedSection]);

    const selectSection = (section: ConfigSectionKey) => {
        setActiveTab(section);
        const next = new URLSearchParams(searchParams);
        next.set("section", section);
        setSearchParams(next, { replace: true });
    };

    const finishConfig = () => {
        const invalidChannel = customChannelsEnabled ? userChannels.find((channel) => channelValidationError(channel)) : undefined;
        if (invalidChannel) {
            selectSection("channels");
            message.warning(`${invalidChannel.name || "未命名渠道"}：${channelValidationError(invalidChannel)}`);
            focusInvalidChannelField(invalidChannel);
            return;
        }
        if (!effectiveConfig.channels.some(isChannelReady)) {
            selectSection("channels");
            message.error(customChannelsEnabled ? (shouldPromptContinue ? "请先完成至少一个渠道的 Base URL、API Key 和模型配置" : "当前没有可用渠道，请先完成连接信息和模型配置") : "当前没有可用的系统模型，请联系管理员配置系统渠道");
            return;
        }
        message.success("配置已保存，正在返回创作页面");
        navigate(-1);
    };

    const panes: Record<ConfigSectionKey, ReactNode> = {
        general: <SettingsPane><GeneralSettingsPane /></SettingsPane>,
        diagnostics: <SettingsPane><section aria-label="问题诊断"><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-semibold">问题诊断</h2><Button onClick={() => selectSection("channels")}>返回渠道设置</Button></div><DiagnosticsPanel embedded taskId={searchParams.get("taskId") || undefined} projectId={searchParams.get("projectId") || undefined} /></section></SettingsPane>,
        channels: (
            <SettingsPane>
                <ChannelSettingsPane onOpenDiagnostics={() => selectSection("diagnostics")} />
                <div className="settings-section model-default-section">
                    <div className="settings-pane-header">
                        <div className="min-w-0">
                            <h2>默认模型</h2>
                        </div>
                        {/* MUJIANG: 本机生成分区接回 ComfyUI 插件设置（路线 B） */}
                        <Button onClick={() => selectSection("local-gen")}>本机生成</Button>
                    </div>
                    <ModelDefaultGrid config={effectiveConfig} onChange={(key, model) => updateConfig(key, model)} />
                </div>
            </SettingsPane>
        ),
        prompts: (
            <SettingsPane>
                <PageHeader title="提示词与反推指令" />
                <PromptPreferencesPane />
            </SettingsPane>
        ),
        storage: (
            <SettingsPane>
                <PageHeader title="存储设置" />
                <StorageSettingsPane />
            </SettingsPane>
        ),
        "local-gen": (
            <SettingsPane>
                {/* MUJIANG: 从渠道页进入本机生成后能回到渠道 */}
                <div className="settings-pane-header">
                    <Button onClick={() => selectSection("channels")}>返回渠道</Button>
                </div>
                <ComfyUISettingsPane />
                <div className="settings-section"><CharacterSheetSettings config={effectiveConfig} onModelChange={model => updateConfig("characterSheetModel", model)} /></div>
            </SettingsPane>
        ),
        models: (
            <SettingsPane>
                <div className="settings-pane-header">
                    <div className="min-w-0">
                        <h2>模型选择</h2>
                        <p>按领域选择默认模型；模型能力和接口格式在渠道“模型与能力”中配置。</p>
                    </div>
                </div>
                <div className="settings-section">
                            <ModelDefaultGrid config={effectiveConfig} onChange={(key, model) => updateConfig(key, model)} onOpenChannels={customChannelsEnabled ? () => selectSection("channels") : undefined} />
                </div>
            </SettingsPane>
        ),
    };

    if (requestedSection === "assistant") {
        return <Navigate to="/skills" replace />;
    }

    return (
        <main className="settings-page app-workspace-page app-user-workspace app-section-page flex h-full min-h-0 flex-col text-foreground">
                {shouldPromptContinue ? <div className="settings-topbar shrink-0">
                    <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                        {shouldPromptContinue ? <>
                        <Button icon={<ArrowLeft className="size-4" />} onClick={() => navigate(-1)}>返回创作</Button>
                        <Button type="primary" onClick={finishConfig}>保存并返回</Button>
                        </> : null}
                    </div>
                </div> : null}
            <div className="settings-library-frame flex min-h-0 flex-1 flex-col md:flex-row">
                <section className="settings-content flex min-h-0 min-w-0 flex-1 flex-col">
                    <div className="app-workspace-scroll app-section-page-content min-h-0 flex-1 overflow-y-auto overscroll-contain">
                        <div className="settings-pane-root mx-auto w-full max-w-none">
                            {panes[activeTab]}
                        </div>
                    </div>
                </section>
            </div>

        </main>
    );
}

function SettingsPane({ children, fill = false }: { children: ReactNode; fill?: boolean }) {
    return <div className={fill ? "settings-pane h-full" : "settings-pane"}>{children}</div>;
}
