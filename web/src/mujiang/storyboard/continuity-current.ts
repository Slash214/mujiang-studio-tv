import { t8RowInput } from "./t8-row-prompt";
import { compileT8Prompt } from "../../../../plugins/mujiang-comfyui/lib/t8-prompt.mjs";
import { storyboardRowReferenceNodeIds } from "@/lib/canvas/canvas-storyboard-materializer";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type StoryboardRow } from "@/types/canvas";
import { nearestDisplayFrames } from "./continuity";
import type { ContinuityJob } from "./continuity-replay";

export type CurrentShot = {prompt:string; seconds:number; issues?:string[]; refs:string[]; first?:string; keys:string[]; bindings?:{nodeId:string;role:string;priority:number}[]};
export function bindingSignature(row: CurrentShot) {
    return JSON.stringify([row.first, row.refs, row.keys, row.bindings]);
}

export function captureRows(script:CanvasNodeData,rows:StoryboardRow[],nodes:CanvasNodeData[],connections:CanvasConnection[], startIndex=0) {
    return Object.fromEntries(rows.map((row,i)=>{
        // Inputs auto-connected to the combined output are the union of every shot. Read the row bindings and row handle only.
        const bindings=(row.assetBindings??[]).filter(b=>b.role!=="motion").map(({nodeId,role,priority})=>({nodeId,role,priority}));
        const motionOnly=new Set((row.assetBindings??[]).filter(b=>b.role==="motion"&&!bindings.some(a=>a.nodeId===b.nodeId)).map(b=>b.nodeId));
        let refs=storyboardRowReferenceNodeIds(script,row,nodes,connections,false,undefined,CanvasNodeType.Image)
            .filter(id=>!motionOnly.has(id)&&nodes.some(n=>n.id===id&&n.type===CanvasNodeType.Image));
        const first=startIndex+i===0 ? row.imageNodeId : undefined;
        let prompt=(row.videoMotionPrompt || row.plotDescription).trim();
        let issues:string[] | undefined;
        if(row.subShots?.length || row.continuity?.start || row.continuity?.end){
            const structured=t8RowInput(row,script,nodes,connections,undefined,{firstFrameId:first,continuing:startIndex+i>0});
            refs=structured.referenceIds;
            prompt=compileT8Prompt(structured.input).prompt;
            if(structured.input.issues.length) issues=structured.input.issues;
        }
        const keys=[...(first?[first]:[]),...refs].map(id=>nodes.find(n=>n.id===id)?.metadata?.storageKey ?? "");
        return [row.id,{prompt,...(issues && {issues}),seconds:row.durationSeconds,refs,first,keys,bindings} satisfies CurrentShot];
    })) as Record<string,CurrentShot>;
}

export function revisionDifferences(job:ContinuityJob,script:CanvasNodeData,nodes:CanvasNodeData[],connections:CanvasConnection[]) {
    const rows=script.metadata?.storyboard?.rows ?? [];
    return job.timeline.shots.map((shot,i)=>{
        const row=rows.find(r=>r.id===shot.id);
        if(!row) return {id:shot.id,number:shot.shotNumber,changes:["分镜已删除"],current:undefined,frames:shot.frames,previous:undefined};
        // Include only the first shot's opening frame. Other rows' frame nodes are never input.
        const current=captureRows(script,[row],nodes,connections,i)[row.id];
        const prev=job.storyboardInputs?.[shot.id];
        const changes:string[]=[];
        if(prev && current.prompt!==prev.prompt)changes.push("提示词");
        const adjusted=nearestDisplayFrames(current.seconds,i);
        const durationChanged=prev ? current.seconds!==prev.seconds : adjusted!==shot.frames;
        if(durationChanged)changes.push("时长");
        const actual=[...(current.first?[current.first]:[]),...current.refs];
        const old=prev?[...(prev.first?[prev.first]:[]),...prev.refs]:[...(i===0&&job.timeline.firstFrameNodeId?[job.timeline.firstFrameNodeId]:[]),...(shot.referenceNodeIds ?? [])];
        const oldKeys=prev?.keys ?? old.map(id=>job.images?.find(image=>image.id===id)?.storageKey ?? "");
        if(JSON.stringify(actual)!==JSON.stringify(old)||oldKeys.some((key,k)=>key&&key!==current.keys[k]) || (prev?.bindings && JSON.stringify(prev.bindings)!==JSON.stringify(current.bindings)))changes.push("绑定");
        return {id:shot.id,number:shot.shotNumber,changes,current,frames:durationChanged?adjusted:shot.frames,previous:{prompt:prev?.prompt??shot.prompt,ids:old,keys:oldKeys,bindings:prev?.bindings,seconds:prev?.seconds??shot.frames/24}};
    });
}
