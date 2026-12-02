import { Checkbox, Input } from "antd";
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

/** 生成场景包前的确认框：列出将生成几张图、用哪个模型，用户确认后才提交。 */
export function ScenePackDialog({ master, nodes, onCancel, onConfirm }: {
    master: CanvasNodeData; nodes: CanvasNodeData[];
    onCancel: () => void;
    onConfirm: (plan: ScenePackPlan) => void;
}) {
    const config = useEffectiveConfig();
    const model = pluginModelId(editId);
    const enabled = characterSheetModelOptions(config).includes(model);
    const [spaceNote, setSpaceNote] = useState("");
    const [angles, setAngles] = useState(() => SCENE_PACK_ANGLES.map((angle) => ({ ...angle, on: angle.defaultOn })));
    const [interiorId,setInteriorId]=useState(master.metadata?.sceneInteriorId || "");
    const choices=nodes.filter(n=>n.id!==master.id && isSceneMaster(n) && (n.metadata?.storageKey || n.metadata?.content));
    const interior=choices.find(n=>n.id===interiorId);
    const chosen = angles.filter((angle) => angle.on && angle.prompt.trim());
    const packLabel = master.metadata?.scenePack?.label || master.title || "场景";

    return (
        <AppModal open scrollBody width={720} title={`生成场景包 · ${packLabel}`} onCancel={onCancel}
            okText={`确认生成 ${chosen.length} 张`} cancelText="取消"
            okButtonProps={{ disabled: !chosen.length || !enabled || (exteriorSceneTitle(master.title) && chosen.some(a=>a.direction==="S") && !interior) }}
            onOk={() => onConfirm({
                model, interior,
                angles: chosen.map((angle) => ({ label: angle.label, direction: angle.direction, prompt: scenePackPrompt(angle.prompt, spaceNote) })),
            })}>
            <div className="grid gap-4" data-canvas-keyboard-scope>
                <p className="m-0 text-[13px] leading-5 text-[var(--user-ink-muted)]">
                    以这张图为母版，每个角度用多图编辑生成一张，归进同一个场景包；分镜子镜头选角度图时从包里选。母版里最好没有人和文字，否则人脸会被带进每一张角度图。
                </p>
                <p className="m-0 text-xs">出图模型 · 本机 H3 多图参考编辑{!enabled && "（请先在本机生成设置启用）"}</p>
                <label className="grid gap-1 text-xs font-medium">
                    空间说明（可选，建议填）
                    <Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} value={spaceNote} onChange={(event) => setSpaceNote(event.target.value)}
                        placeholder="四面各有什么、门窗在哪、3 到 5 个固定道具放在哪。例：北墙是铺门，东墙是炉子，南墙是工具架，铁砧在屋子中央。" />
                </label>
                {chosen.some(a=>a.direction==="S") && <label>反打图的室内场景参考
                    <select value={interior?.id ?? ""} onChange={e=>setInteriorId(e.target.value)}>
                        <option value="">{exteriorSceneTitle(master.title) ? "请选择同一地点的室内图" : "使用母版"}</option>
                        {choices.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
                    </select>
                </label>}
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
        </AppModal>
    );
}
