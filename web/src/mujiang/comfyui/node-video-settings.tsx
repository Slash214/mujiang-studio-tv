import { Button, Popover } from "antd";
import { Settings2 } from "lucide-react";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";
import { COMFYUI_PLUGIN_CHANNEL_ID, H3_ALLROUND_WORKFLOW_ID, DEFAULT_H3_QUALITY_MODE, H3_QUALITY_MODES, readComfyUISettings, workflowIdFromPluginModel, isPluginModelId } from "./contract";
import { nodeDuration, nodeDurationPatch, nodeVideoOptionPatch, useVideoPresets } from "./video-options";

export function mujiangNodeVideoSettings(node: CanvasNodeData, config: AiConfig, update: (id: string, patch: Partial<CanvasNodeMetadata>) => void) {
    return isPluginModelId(config.model) ? <NodeVideoSettings node={node} config={config} update={update} /> : null;
}

function NodeVideoSettings({ node, config, update }: {
    node: CanvasNodeData;
    config: AiConfig;
    update: (id: string, patch: Partial<CanvasNodeMetadata>) => void;
}) {
    const { data, error, isPending } = useVideoPresets();
    const duration = data && nodeDuration(node.metadata, node.metadata?.seconds ?? config.videoSeconds, data);
    const portrait = ["9:16", "720x1280", "1080x1920", "portrait"].includes(node.metadata?.size ?? config.size);
    const ratio = portrait ? "9:16" : "16:9";
    const allround = workflowIdFromPluginModel(config.model) === H3_ALLROUND_WORKFLOW_ID;
    const options = node.metadata?.providerOptions;
    const qualityMode = options?.[COMFYUI_PLUGIN_CHANNEL_ID]?.qualityMode ??
        readComfyUISettings(config).workflows.find(item => item.workflowId === H3_ALLROUND_WORKFLOW_ID)?.qualityMode ?? DEFAULT_H3_QUALITY_MODE;
    const soundEnabled = (node.metadata?.generateAudio ?? config.videoGenerateAudio) !== "false";
    const panel = <div className="grid gap-2" data-canvas-keyboard-scope>
        {error && <span role="alert">{error.message}</span>}
        <label>时长 <select disabled={!data} value={duration?.frames ?? ""} onChange={(event) => {
            const tier = data?.durations.find((item) => item.frames === Number(event.target.value));
            if (tier) update(node.id, nodeDurationPatch(node.metadata, tier));
        }}>
            {isPending && <option value="">读取中…</option>}
            {data?.durations.map((item) => <option key={item.frames} value={item.frames}>{item.seconds.toFixed(2)} 秒</option>)}
        </select></label>
        <label>画幅 <select value={ratio} onChange={(event) => update(node.id, { size: event.target.value })}>
            <option value="16:9">横屏 16:9</option><option value="9:16">竖屏 9:16</option>
        </select></label>
        {allround ? <>
            <label>生成档位 <select value={String(qualityMode)} onChange={(event) => update(node.id, nodeVideoOptionPatch(node.metadata, {qualityMode: event.target.value}))}>
                {H3_QUALITY_MODES.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select></label>
            <label><input type="checkbox" checked={soundEnabled}
                onChange={(event) => update(node.id, { generateAudio: String(event.target.checked) })} /> 生成声音</label>
            <label><input type="checkbox" disabled={!soundEnabled}
                checked={soundEnabled && options?.[COMFYUI_PLUGIN_CHANNEL_ID]?.replaceDialogueTrack === true}
                onChange={(event) => update(node.id, nodeVideoOptionPatch(node.metadata, {replaceDialogueTrack: event.target.checked}))} /> 用原配音替换音轨</label>
            <small>默认交付导演台生成的声音。替换需指定首帧，并为单镜头连接一段与成片等长的配音。</small>
        </> : <label>分辨率 <select disabled={!data} value={node.metadata?.vquality ?? config.vquality} onChange={(event) => update(node.id, { vquality: event.target.value })}>
            {data?.resolutions.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
        </select></label>}
    </div>;
    return <Popover trigger="click" placement="topLeft" content={panel}>
        <Button size="small" type="text" icon={<Settings2 className="size-3.5" />} aria-label="视频设置">
            {duration && `${duration.seconds.toFixed(2)} 秒 · `}{ratio}
        </Button>
    </Popover>;
}
