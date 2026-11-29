import { Button, Popover } from "antd";
import { Settings2 } from "lucide-react";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";
import { isPluginModelId } from "./contract";
import { nodeDuration, nodeDurationPatch, useVideoPresets } from "./video-options";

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
        <label>分辨率 <select disabled={!data} value={node.metadata?.vquality ?? config.vquality} onChange={(event) => update(node.id, { vquality: event.target.value })}>
            {data?.resolutions.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
        </select></label>
    </div>;
    return <Popover trigger="click" placement="topLeft" content={panel}>
        <Button size="small" type="text" icon={<Settings2 className="size-3.5" />} aria-label="视频设置">
            {duration && `${duration.seconds.toFixed(2)} 秒 · `}{ratio}
        </Button>
    </Popover>;
}
