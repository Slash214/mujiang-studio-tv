import { App, Button, Segmented, Switch } from "antd";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";

import { AppChangelogButton, APP_VERSION, formatAppVersionLabel } from "@/components/layout/app-changelog-modal";
import { useNetworkProxySetting } from "@/hooks/use-network-proxy-setting";
import {
    getTaskCompletionSoundEnabled,
    onTaskCompletionSoundChange,
    playTaskCompletionChime,
    setTaskCompletionSoundEnabled,
} from "@/lib/task-completion-sound";
import { NETWORK_PROXY_OPTIONS, networkProxyDescription, networkProxySavedNotice, type NetworkProxyMode } from "@/services/api/network-proxy";
import { useThemeStore } from "@/stores/use-theme-store";
import "@/components/account-settings/account-settings.css";

export function GeneralSettingsPane() {
    const { message } = App.useApp();
    const [soundEnabled, setSoundEnabled] = useState<boolean>(() => getTaskCompletionSoundEnabled());
    const navigate = useNavigate();
    const theme = useThemeStore((state) => state.preference);
    const setTheme = useThemeStore((state) => state.setTheme);
    const installedVersion = formatAppVersionLabel(APP_VERSION);
    const {
        status: proxyStatus,
        loading: proxyLoading,
        saving: proxySaving,
        error: proxyError,
        refresh: refreshProxy,
        saveMode: saveProxyMode,
    } = useNetworkProxySetting(true);
    useEffect(() => onTaskCompletionSoundChange(() => setSoundEnabled(getTaskCompletionSoundEnabled())), []);
    const handleProxyModeChange = async (mode: NetworkProxyMode) => {
        if (proxyStatus?.mode === mode || proxySaving) return;
        const next = await saveProxyMode(mode);
        if (next) {
            message.success(networkProxySavedNotice(mode, next.assistantRestartPending));
        }
    };
    return <section className="settings-section account-settings-content" aria-label="通用设置">
        <h2>通用设置</h2>
        <div className="account-setting-row"><h3>外观</h3><Segmented className="account-appearance-control" aria-label="外观模式" value={theme} options={[{ label: "浅色", value: "light" }, { label: "深色", value: "dark" }, { label: "跟随系统", value: "system" }]} onChange={(value) => setTheme(value)} /></div>
        <div className="account-setting-row">
            <div><h3>任务完成提示音</h3><p>画布或创作任务生成完成后播放轻柔提示音</p></div>
            <Switch
                checked={soundEnabled}
                aria-label="任务完成提示音"
                onChange={(checked) => {
                    setTaskCompletionSoundEnabled(checked);
                    setSoundEnabled(checked);
                    if (checked) playTaskCompletionChime({ force: true });
                }}
            />
        </div>
        <div className="account-setting-row">
            <div>
                <h3>网络代理</h3>
                <p>{networkProxyDescription(proxyStatus, proxyLoading, Boolean(proxyError))}</p>
                {proxyStatus?.assistantRestartPending ? <p role="status">助手当前正忙或正在重启，空闲后将自动应用新设置。</p> : null}
                {proxyError ? <p role="alert" className="account-setting-error">{proxyError}</p> : null}
            </div>
            {!proxyStatus && proxyError ? (
                <Button loading={proxyLoading} onClick={() => void refreshProxy()}>重试</Button>
            ) : (
                <Segmented
                    className="account-proxy-control"
                    aria-label="网络代理"
                    value={proxyStatus?.mode ?? "system"}
                    disabled={proxyLoading || proxySaving || !proxyStatus}
                    options={NETWORK_PROXY_OPTIONS}
                    onChange={(value) => void handleProxyModeChange(value as NetworkProxyMode)}
                />
            )}
        </div>
        <div className="account-setting-row"><div><h3>提示词与反推指令</h3><p>自定义图片反推、视频反推默认指令及平台提示词模板</p></div><Button onClick={() => navigate("/settings?section=prompts")}>打开</Button></div>
        <div className="account-setting-row"><div><h3>存储设置</h3><p>管理素材、缓存与本地存储位置</p></div><Button onClick={() => navigate("/settings?section=storage")}>打开</Button></div>
        <div className="account-setting-row"><div><h3>版本与更新日志</h3><p>{installedVersion ? `当前版本 ${installedVersion}，查看版本记录与第三方许可` : "查看版本记录与第三方许可"}</p></div><AppChangelogButton appearance="button" version={installedVersion} label="查看" /></div>

        <div className="account-setting-row"><h3>问题诊断</h3><Button onClick={() => navigate("/settings?section=diagnostics")}>打开</Button></div>
    </section>;
}
