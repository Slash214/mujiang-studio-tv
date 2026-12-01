import { App, Button, Input, Select } from "antd";
import { useEffect, useState } from "react";
import { getCharacterSheetPreset, resetCharacterSheetPreset, saveCharacterSheetPreset } from "@/services/api/character-sheet-preset";

import { characterSheetModelOptions } from "@/mujiang/character-sheet/generation";
import { modelDisplayName, resolveModelChannel, type AiConfig } from "@/stores/use-config-store";

export function CharacterSheetSettings({ config, onModelChange }: { config: AiConfig; onModelChange: (model: string) => void }) {
    const { message } = App.useApp();
    const [saved, setSaved] = useState<string>();
    const [draft, setDraft] = useState("");
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let active = true;
        setError("");
        getCharacterSheetPreset().then(content => {
            if (active) { setSaved(content); setDraft(content); }
        }).catch(cause => {
            if (active) setError(cause instanceof Error ? cause.message : "读取模板失败");
        });
        return () => { active = false; };
    }, [attempt]);

    async function persist(reset: boolean) {
        setBusy(true);
        setError("");
        try {
            const content = reset ? await resetCharacterSheetPreset() : await saveCharacterSheetPreset(draft);
            setSaved(content);
            setDraft(content);
            message.success(reset ? "已恢复默认模板" : "已保存角色卡模板");
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : "保存模板失败");
        } finally { setBusy(false); }
    }

    return <section className="space-y-2" aria-label="角色卡模板">
        <h3 className="text-sm">角色卡模板</h3>
        <label className="block space-y-1">
            <span>四视图默认出图模型</span>
            <Select aria-label="四视图默认出图模型" className="w-full" allowClear
                placeholder="自动选择首个启用的 gpt-image 系列模型"
                value={config.characterSheetModel || undefined}
                options={characterSheetModelOptions(config).map(value => ({
                    value, label: modelDisplayName(config, value) + " · " + resolveModelChannel(config, value).name,
                }))}
                onChange={value => onModelChange(value || "")} />
        </label>
        <label className="block space-y-1">
            <span>四视图角色卡</span>
            <Input.TextArea value={draft} onChange={event => setDraft(event.target.value)} rows={6}
                disabled={busy || saved === undefined} maxLength={12000} />
        </label>
        <p className="text-xs text-foreground/65">保存后，新建角色设定图会填入此模板，已有节点保留原提示词。</p>
        {error && <p role="alert">{error}</p>}
        {saved === undefined ? error && <Button onClick={() => setAttempt(n => n + 1)}>重试</Button> :
            <div className="flex gap-2">
                <Button type="primary" disabled={busy || !draft.trim() || draft.trim() === saved} onClick={() => void persist(false)}>保存模板</Button>
                <Button disabled={busy} onClick={() => void persist(true)}>恢复默认</Button>
            </div>}
    </section>;
}
