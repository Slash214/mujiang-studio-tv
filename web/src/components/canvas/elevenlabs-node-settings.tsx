import type { AiConfig } from "@/stores/use-config-store";
import { modelOptionName, resolveModelChannel } from "@/stores/use-config-store";
import { ELEVENLABS_PLUGIN_CHANNEL_ID } from "@/lib/plugin-managed-channel";
import type { CanvasNodeMetadata } from "@/types/canvas";

const labels = { stability: "稳定度", similarity_boost: "相似度", style: "风格强度", speed: "语速" };

export function ElevenLabsNodeSettings({config, options, onChange}: {
    config: AiConfig;
    options: CanvasNodeMetadata["providerOptions"];
    onChange: (options: NonNullable<CanvasNodeMetadata["providerOptions"]>) => void;
}) {
    const channel = resolveModelChannel(config, config.model);
    if (channel.id !== ELEVENLABS_PLUGIN_CHANNEL_ID) return null;
    const profile = channel.modelProfiles?.find(item => item.model === modelOptionName(config.model));
    const supported = profile?.supportedVoiceSettings;
    if (!Array.isArray(supported)) return null;
    const saved = options?.[channel.id] || {};
    return <div className="grid grid-cols-2 gap-2">{Object.entries(labels).filter(([key]) => supported.includes(key)).map(([key, label]) =>
        <label key={key} className="grid gap-1 text-xs">{label}
            <input type="number" className="rounded border border-border bg-transparent px-2 py-1" placeholder="沿用音色设置"
                min={key === "speed" ? 0.7 : 0} max={key === "speed" ? 1.2 : 1} step="0.01"
                value={typeof saved[key] === "number" ? String(saved[key]) : ""}
                onChange={event => {
                    const next = { ...saved };
                    if (event.target.value === "") delete next[key];
                    else next[key] = event.target.valueAsNumber;
                    onChange({ ...options, [channel.id]: next });
                }} />
        </label>)}<label className="col-span-2">MP3 码率 <select value={String(saved.outputFormat ?? "")} onChange={event => {
            const next = { ...saved };
            if (event.target.value) next.outputFormat = event.target.value;
            else delete next.outputFormat;
            onChange({ ...options, [channel.id]: next });
        }}><option value="">沿用渠道或模型设置</option><option value="mp3_44100_192">192 kbps</option><option value="mp3_44100_128">128 kbps</option></select></label><label className="col-span-2"><input type="checkbox" checked={saved.withTimestamps === true}
            onChange={event => onChange({ ...options, [channel.id]: { ...saved, withTimestamps: event.target.checked } })} /> 保存字符时间戳</label></div>;
}
