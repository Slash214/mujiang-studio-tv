import { App, Checkbox, Input, Tabs } from "antd";
import { useState } from "react";

import { AppModal } from "@/components/ui/product/app-modal";
import { characterSheetModelOptions } from "@/mujiang/character-sheet/generation";
import { pluginModelId } from "@/mujiang/comfyui/contract";
import { editId } from "@/mujiang/comfyui/image-workflows";
import { useEffectiveConfig } from "@/stores/use-config-store";
import type { CanvasNodeData } from "@/types/canvas";
import { SCENE_PACK_ANGLES, scenePackPrompt } from "./angles";
import { isSceneMaster, exteriorSceneTitle } from "../storyboard/scene-views";
import type { ScenePackPlan } from "./submit";
import { ScenePackAssignPanel } from "./assign-existing-panel";
import { scenePackMoves, type ScenePackPick } from "./assign";

type ScenePackTab = "generate" | "existing" | "assign";

/**
 * 「场景包」唯一入口：
 * - 生成新角度：以母版用多图编辑生成反打、侧面、俯视等角度图，确认后才提交；
 * - 参考室内图出方位：从画布里选同一地点的室内图作空间参考，并填主色，生成四张方位图；
 * - 归入已有图：把画布上已有的图直接标成这个包的角度图，不生成新图。
 */
export function ScenePackDialog({ master, nodes, onCancel, onConfirm, onChooseExisting, onAssign }: {
    master: CanvasNodeData; nodes: CanvasNodeData[];
    onCancel: () => void;
    onConfirm: (plan: ScenePackPlan) => void;
    onChooseExisting: (interior: CanvasNodeData | undefined, palette: string) => void;
    onAssign: (picks: ScenePackPick[]) => void;
}) {
    const { modal } = App.useApp();
    const config = useEffectiveConfig();
    const model = pluginModelId(editId);
    const enabled = characterSheetModelOptions(config).includes(model);
    const canChooseExisting = isSceneMaster(master);
    const [tab, setTab] = useState<ScenePackTab>("generate");
    const [spaceNote, setSpaceNote] = useState("");
    const [palette, setPalette] = useState(master.metadata?.scenePalette || "");
    const [angles, setAngles] = useState(() => SCENE_PACK_ANGLES.map((angle) => ({ ...angle, on: angle.defaultOn })));
    const [interiorId,setInteriorId]=useState(master.metadata?.sceneInteriorId || "");
    const choices=nodes.filter(n=>n.id!==master.id && isSceneMaster(n) && (n.metadata?.storageKey || n.metadata?.content));
    const interior=choices.find(n=>n.id===interiorId);
    const exterior = exteriorSceneTitle(master.title);
    const chosen = angles.filter((angle) => angle.on && angle.prompt.trim());
    const packLabel = master.metadata?.scenePack?.label || master.title || "场景";
    const [picks, setPicks] = useState<ScenePackPick[]>([]);
    const generating = tab === "generate";
    const packTitle = master.metadata?.scenePack?.role === "master" ? master.metadata.scenePack.label : master.title || "场景";
    const confirmAssign = () => {
        const cleaned = picks.map(pick => ({ ...pick, label: pick.label.trim() }));
        const moves = scenePackMoves(master, nodes, cleaned);
        if (!moves.length) return onAssign(cleaned);
        modal.confirm({
            title: "移动到这个场景包？",
            okText: "确认移动",
            cancelText: "取消",
            content: <ul className="m-0 grid gap-1 pl-4">{moves.map(move => <li key={move.nodeId}>「{move.title}」将从「{move.from}」移到「{packTitle}」</li>)}</ul>,
            onOk: () => onAssign(cleaned),
        });
    };

    const interiorSelect = (emptyLabel: string) => (
        <label className="grid gap-1 text-xs font-medium">
            反打图的室内场景参考
            <select className="block w-full" value={interior?.id ?? ""} onChange={e=>setInteriorId(e.target.value)}>
                <option value="">{exterior ? "请选择同一地点的室内图" : emptyLabel}</option>
                {choices.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
            </select>
        </label>
    );

    const generatePanel = (
        <div className="grid gap-4">
            <p className="m-0 text-[13px] leading-5 text-[var(--user-ink-muted)]">
                以这张图为母版，每个角度用多图编辑生成一张，归进同一个场景包；分镜子镜头选角度图时从包里选。母版里最好没有人和文字，否则人脸会被带进每一张角度图。
            </p>
            <p className="m-0 text-xs">出图模型 · 本机 H3 多图参考编辑{!enabled && "（请先在本机生成设置启用）"}</p>
            <label className="grid gap-1 text-xs font-medium">
                空间说明（可选，建议填）
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} value={spaceNote} onChange={(event) => setSpaceNote(event.target.value)}
                    placeholder="四面各有什么、门窗在哪、3 到 5 个固定道具放在哪。例：北墙是铺门，东墙是炉子，南墙是工具架，铁砧在屋子中央。" />
            </label>
            {chosen.some(a=>a.direction==="S") && interiorSelect("使用母版")}
            <fieldset className="m-0 grid gap-2 border-0 p-0">
                <legend className="mb-1 text-xs font-medium">角度</legend>
                {angles.map((angle, index) => (
                    <div key={angle.key} className="grid gap-1">
                        <Checkbox checked={angle.on} onChange={(event) => setAngles(angles.map((item, i) => (i === index ? { ...item, on: event.target.checked } : item)))}>
                            {angle.label}
                        </Checkbox>
                        {angle.on && (
                            <Input.TextArea aria-label={`${angle.label}机位说明`} autoSize={{ minRows: 2, maxRows: 4 }} value={angle.prompt}
                                onChange={(event) => setAngles(angles.map((item, i) => (i === index ? { ...item, prompt: event.target.value } : item)))} />
                        )}
                    </div>
                ))}
            </fieldset>
            <p className="m-0 text-[13px] font-medium leading-5" role="status">
                将生成 {chosen.length} 张图，在本机 ComfyUI 排队出图，不收费。
            </p>
        </div>
    );

    const existingPanel = (
        <div className="grid gap-4">
            <p className="m-0 text-[13px] leading-5 text-[var(--user-ink-muted)]">
                从画布里选同一地点已有的场景图作空间参考，按反打、左侧、右侧、俯视出方位图；已经出过的方位不会重复生成。
            </p>
            {interiorSelect("当前主图即为空间参考")}
            <label className="grid gap-1 text-xs font-medium">
                场景主色
                <Input value={palette} placeholder="例如白墙、红黄色带" onChange={(event) => setPalette(event.target.value)} />
            </label>
        </div>
    );

    return (
        <AppModal open scrollBody width={720} title={`场景包 · ${packLabel}`} onCancel={onCancel}
            okText={generating ? `确认生成 ${chosen.length} 张` : tab === "existing" ? "生成方位图" : `归入 ${picks.length} 张`} cancelText="取消"
            okButtonProps={{ disabled: generating
                ? !chosen.length || !enabled || (exterior && chosen.some(a=>a.direction==="S") && !interior)
                : tab === "existing" ? exterior && !interior : !picks.length || picks.some(pick => !pick.label.trim()) }}
            onOk={() => {
                if (generating) return onConfirm({
                    model, interior,
                    angles: chosen.map((angle) => ({ label: angle.label, direction: angle.direction, prompt: scenePackPrompt(angle.prompt, spaceNote) })),
                });
                if (tab === "existing") return onChooseExisting(interior, palette.trim());
                confirmAssign();
            }}>
            <div data-canvas-keyboard-scope>
                <Tabs activeKey={tab} onChange={(key) => setTab(key as ScenePackTab)} items={[
                    { key: "generate", label: "生成新角度", children: generatePanel },
                    { key: "existing", label: "参考室内图出方位", disabled: !canChooseExisting, children: existingPanel },
                    { key: "assign", label: "归入已有图", children: <ScenePackAssignPanel master={master} nodes={nodes} picks={picks} onChange={setPicks} /> },
                ]} />
                {!canChooseExisting && (
                    <p className="m-0 text-xs text-[var(--user-ink-muted)]">「参考室内图出方位」只对场景母版图可用（标题以「场景_」开头，或资产分类为场景）。</p>
                )}
            </div>
        </AppModal>
    );
}
