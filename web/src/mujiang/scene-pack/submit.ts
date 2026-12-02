import { exteriorSceneTitle, reverseInteriorGuide, sceneViews, type SceneDirection } from "../storyboard/scene-views";
import { nanoid } from "nanoid";
import type { CanvasNodeData, CanvasNodeMetadata, ScenePackDirection, ScenePackMembership } from "@/types/canvas";

export type ScenePackPlan = { model: string; interior?: CanvasNodeData; angles: Array<{ label: string; direction?: ScenePackDirection; prompt: string }> };

type GenerateEdit = (node: CanvasNodeData, payload: {
    prompt: string;
    title: string;
    sceneReference?: CanvasNodeData;
    editType: "angle";
    generationConfig: { count: string; model: string };
    nodeMetadata: Partial<CanvasNodeMetadata>;
    onAccepted: () => void;
}) => Promise<boolean>;

/** 母版沿用已有包号，重复生成会追加进同一个包。 */
export function masterMembership(master: CanvasNodeData): ScenePackMembership {
    const existing = master.metadata?.scenePack;
    if (existing?.role === "master") return existing;
    return { packId: nanoid(), role: "master", label: master.title || "场景" };
}

const packDirections = { reverse:"S", left:"W", right:"E", overhead:"top" } as const;

export function angleMetadata(masterId:string, packId:string, label:string, direction?:ScenePackDirection) {
    const sceneDirection = (Object.keys(packDirections) as SceneDirection[]).find(key => packDirections[key] === direction);
    return {sceneMasterId:masterId, sceneDirection, scenePack:{packId,role:"angle" as const,label,direction}};
}

export function sceneViewMetadata(masterId:string, packId:string, view:SceneDirection) {
    return angleMetadata(masterId,packId,sceneViews[view],packDirections[view]);
}

/**
 * 标记母版后逐个角度提交多图编辑：每张以母版为图 1，结果节点带同一包号。
 * 角度逐张生成，以免多个方位节点同时更新同一画布版本。
 */
export async function submitScenePack(master: CanvasNodeData, plan: ScenePackPlan, deps: {
    tagMaster: (nodeId: string, scenePack: ScenePackMembership) => void;
    generate: GenerateEdit;
}) {
    if (exteriorSceneTitle(master.title) && plan.angles.some(angle=>angle.direction==="S") && !plan.interior)
        throw new Error("请指定同一地点的室内场景图，再生成店外反打");
    const pack = masterMembership(master);
    deps.tagMaster(master.id, pack);
    const taggedMaster = { ...master, metadata: { ...master.metadata, scenePack: pack } };
    for (const angle of plan.angles) {
        const interior = angle.direction==="S" ? plan.interior : undefined;
        const metadata = {
            ...(interior && {sceneInteriorId:interior.id}),
            ...angleMetadata(master.id,pack.packId,angle.label,angle.direction),
        };
        const completed = await deps.generate(taggedMaster, {
            prompt: interior ? angle.prompt+"\n"+reverseInteriorGuide : angle.prompt,
            sceneReference:interior,
            title: `${pack.label}_${angle.label}`,
            editType: "angle",
            generationConfig: { count: "1", model: plan.model },
            nodeMetadata: metadata,
            onAccepted: () => undefined,
        });
        if (!completed) break;
    }
    return pack;
}
