import { compileTranslatedT8Prompt } from "../../../../plugins/mujiang-comfyui/lib/t8-prompt.mjs";
import { resolveT8References } from "@/mujiang/character-sheet/t8-references";
import { resolveProjectCanvasStyle } from "@/lib/canvas/canvas-style-catalog";
import { storyboardAssetRoleForNode } from "@/lib/canvas/canvas-storyboard-assets";
import { storyboardRowReferenceNodeIds } from "@/lib/canvas/canvas-storyboard-materializer";
import { CanvasNodeType, type CanvasNodeData, type CanvasConnection, type StoryboardRow } from "@/types/canvas";
import type { Project } from "@/services/api/projects";

export type T8ProjectStyle = Partial<Pick<Project,"stylePresetId"|"styleProfileJson"|"aspectRatio">>;

export function t8RowInput(row: StoryboardRow, script: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[],
    project?: T8ProjectStyle, options: {continuing?:boolean; firstFrameId?:string; aspectRatio?:string; seconds?:number} = {}) {
    const nodeById = new Map(nodes.map(node => [node.id,node]));
    const refs = storyboardRowReferenceNodeIds(script,row,nodes,connections,false,row.videoNodeId,CanvasNodeType.Image)
        .filter(id => {const node = nodeById.get(id); return node?.type === CanvasNodeType.Image && (node.metadata?.content || node.metadata?.storageKey);});
    const {images,characters} = resolveT8References(row,nodes,refs);
    const selected = images.filter(image => image.nodeId !== options.firstFrameId);
    const subjects = selected.map(image => {
        const bound = nodeById.get(image.originalNodeId)!;
        const role = row.assetBindings?.find(binding => binding.nodeId === bound.id)?.role || storyboardAssetRoleForNode(bound) || "prop";
        const character = characters.find(item => item.nodeId === image.nodeId);
        return {nodeId:image.nodeId, role:character ? "character" : role,
            name:character?.name || bound.title, speakerName:character?.name,
            retention:character ? [character.description,character.clothing,character.distinguishingMark,character.shoes].filter(Boolean).join("; ") : undefined};
    });
    const style = resolveProjectCanvasStyle(project?.stylePresetId,project?.styleProfileJson)?.prompt ||
        nodes.find(node => node.metadata?.workflowKind === "styleboard")?.metadata?.content || "";
    const {plotDescription,videoMotionPrompt,motion,timeBeats,dialogue,durationSeconds,audioEffects,emotion,camera} = row;
    const input = {row:{plotDescription,videoMotionPrompt,motion,timeBeats,dialogue,durationSeconds:options.seconds ?? durationSeconds,audioEffects,emotion,camera},
        subjects,style,aspectRatio:options.aspectRatio || project?.aspectRatio || "16:9",continuing:Boolean(options.continuing),
        openingFrame:Boolean(options.firstFrameId),override:row.t8PromptOverride};
    return {input, referenceIds:selected.map(image=>image.nodeId),firstPanelNodeIds:selected.filter(image=>image.firstPanel).map(image=>image.nodeId)};
}

const compilations = new Map<string,Promise<{prompt:string;warning:string}>>();
export function compiledT8Row(input: ReturnType<typeof t8RowInput>["input"]) {
    const key = JSON.stringify(input);
    let result = compilations.get(key);
    if (!result) {
        result = Promise.resolve(compileTranslatedT8Prompt(input,async text => (await import("./t8-translation")).translateT8Text(text))).catch((error:unknown) => {
            compilations.delete(key);
            throw error;
        });
        if (compilations.size >= 128) compilations.delete(compilations.keys().next().value!);
        compilations.set(key,result);
    }
    return result;
}
