import { resolveResourceUrl } from "@/services/api/resources";
import { resolveSceneViews } from "./scene-views";
import { compileT8Prompt } from "../../../../plugins/mujiang-comfyui/lib/t8-prompt.mjs";
import { resolveT8References } from "@/mujiang/character-sheet/t8-references";
import { resolveProjectCanvasStyle } from "@/lib/canvas/canvas-style-catalog";
import { storyboardAssetRoleForNode } from "@/lib/canvas/canvas-storyboard-assets";
import { storyboardRowReferenceNodeIds } from "@/lib/canvas/canvas-storyboard-materializer";
import { CanvasNodeType, type CanvasNodeData, type CanvasConnection, type StoryboardRow } from "@/types/canvas";
import type { Project } from "@/services/api/projects";

export type T8ProjectStyle = Partial<Pick<Project,"stylePresetId"|"styleProfileJson"|"aspectRatio">>;

export function suggestsEndAnchor(row:StoryboardRow) {
    if (row.transition && row.transition !== "continuous") return false;
    const motion = [row.camera,row.motion,row.videoMotionPrompt,row.plotDescription,row.performanceBlocking,row.continuityOut].join(" ");
    return /出门|进门|推门|穿过.{0,6}门|走出|走进|跨过.{0,6}门槛|上楼|下楼|走下.{0,4}车|步入|穿门|through the door|cross(?:es)? the threshold|walks? (?:out of|into) /i.test(motion);
}

export function t8RowInput(row: StoryboardRow, script: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[],
    project?: T8ProjectStyle, options: {useEndAnchor?:boolean; continuing?:boolean; firstFrameId?:string; aspectRatio?:string; seconds?:number} = {}) {
    const nodeById = new Map(nodes.map(node => [node.id,node]));
    const refs = storyboardRowReferenceNodeIds(script,row,nodes,connections,false,row.videoNodeId,CanvasNodeType.Image)
        .filter(id => {const node = nodeById.get(id); return node?.type === CanvasNodeType.Image && (node.metadata?.content || node.metadata?.storageKey);});
    const rows=script.metadata?.storyboard?.rows ?? [];
    const index=rows.findIndex(r=>r.id===row.id);
    const crosses = suggestsEndAnchor(row);
    if(options.continuing && crosses && index>0) {
        for(const binding of rows[index-1].assetBindings ?? []) {
            if(binding.role==="environment" && !refs.includes(binding.nodeId) && nodeById.has(binding.nodeId)) refs.push(binding.nodeId);
        }
    }
    const scene = resolveSceneViews(row,nodes,refs);
    const {images,characters} = resolveT8References(row,nodes,scene.ids);
    const selected = images.filter(image => image.nodeId !== options.firstFrameId);
    const subjects = selected.map((image,index) => {
        const bound = nodeById.get(image.originalNodeId)!;
        const role = bound.metadata?.sceneMasterId ? "environment" :
            row.assetBindings?.find(binding => binding.nodeId === bound.id)?.role || storyboardAssetRoleForNode(bound) || "prop";
        const character = characters.find(item => item.nodeId === image.nodeId);
        return {picture:"<Picture "+(index+1+(options.firstFrameId ? 1 : 0))+">",nodeId:image.nodeId, role:character ? "character" : role,
            name:character?.name || bound.title, speakerName:character?.name,
            retention:character ? [character.description,character.clothing,character.distinguishingMark,character.shoes].filter(Boolean).join("; ") : undefined};
    });
    const style = resolveProjectCanvasStyle(project?.stylePresetId,project?.styleProfileJson)?.prompt ||
        nodes.find(node => node.metadata?.workflowKind === "styleboard")?.metadata?.content || "";
    const {plotDescription,videoMotionPrompt,motion,timeBeats,dialogue,durationSeconds,audioEffects,emotion,camera} = row;
    const blocking = {positions:row.performanceBlocking, exit:row.continuityOut, framing:row.shotSize};
    const backgrounds=scene.backgrounds.map(id=>selected.findIndex(n=>n.nodeId===id)).filter(index=>index>=0).map(index=>"background matches <Picture "+(index+1+(options.firstFrameId?1:0))+">");
    const anchor = options.useEndAnchor && row.endAnchorNodeId && nodeById.get(row.endAnchorNodeId);
    const endAnchor = anchor ? resolveResourceUrl(anchor.metadata?.storageKey,anchor.metadata?.content) : undefined;
    const input = {endAnchor,missingSceneViews:scene.missing,cameraPill:row.cameraPill,transition:row.transition,blocking,backgrounds:endAnchor ? [] : backgrounds,layoutGuides:scene.layouts,row:{plotDescription,videoMotionPrompt,motion,timeBeats,dialogue,durationSeconds:options.seconds ?? durationSeconds,audioEffects,emotion,camera},
        subjects,style:style || "Semi-realistic 3D animation, refined cinematic render",aspectRatio:options.aspectRatio || project?.aspectRatio || "16:9",continuing:Boolean(options.continuing),
        openingFrame:Boolean(options.firstFrameId),override:row.t8PromptOverride};
    return {input, referenceIds:selected.map(image=>image.nodeId),firstPanelNodeIds:selected.filter(image=>image.firstPanel).map(image=>image.nodeId)};
}

type CompiledShot = {prompt:string;warning:string;endLedger:string};
const compilations = new Map<string,Promise<CompiledShot>>();
export async function compiledT8Row(input:ReturnType<typeof t8RowInput>["input"],previousLedger=""):Promise<CompiledShot> {
    if (input.missingSceneViews.length) throw new Error("当前机位缺少方位图，请在场景主图选择「出方位图」："+input.missingSceneViews.join("、"));
    const fallback = compileT8Prompt(input);
    const literal = {...fallback,endLedger:input.blocking.exit || input.blocking.positions || fallback.prompt};
    if(input.override?.trim()) return {...literal,endLedger:fallback.prompt};
    const {directorConfig,directShot}=await import("./director-llm");
    const config=directorConfig();
    if(!config.textModel) return literal;
    const key=JSON.stringify([config.textModel,input,previousLedger]);
    let running=compilations.get(key);
    if(!running){
        running=directShot(input,previousLedger,config).then(result=>({...result,warning:fallback.warning})).catch(error=>{
            compilations.delete(key);throw error;
        });
        if(compilations.size>=128) compilations.delete(compilations.keys().next().value!);
        compilations.set(key,running);
    }
    return running;
}
