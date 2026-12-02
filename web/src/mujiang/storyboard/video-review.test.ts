import { it } from "node:test";
import assert from "node:assert/strict";
import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { buildGenerationTaskNodeResult, type GenerationResultMediaIO } from "@/lib/canvas/canvas-generation-task-sync";
import { buildTimelineFromNodes } from "@/lib/timeline/timeline-build";
import { CanvasNodeType as T } from "@/types/canvas";
import type { GenerationTask } from "@/services/api/task-center";
import { continuityPlan, materializeContinuity } from "./continuity";
import { makeRevisionNode } from "./continuity-replay";
import { reviewShotsForNode, type VideoReview } from "./video-review";

const position = {x:0,y:0};
function report(ids:string[],warned=2): VideoReview {
    return {status:"warning",shots:ids.map((id,i)=>({id,startSeconds:i*4,endSeconds:(i+1)*4,
        contactSheetUrl:`/api/resources/${id}/file`,sceneCuts:i===warned?[1.4]:[],warnings:i===warned?["镜头内切换 1 次"]:[]}))};
}
const media = {resolveMediaUrl:async (_key:string,url:string)=>url} as GenerationResultMediaIO;
function task(id:string,review:VideoReview) {
    return {id,type:"video_generation",status:"succeeded",prompt:"测试",resultJson:JSON.stringify({
        mode:"video",t8Review:review, video:{storageKey:"resource:"+id,url:`/api/resources/${id}/file`,width:1280,height:720,durationMs:55459},
    })} as GenerationTask;
}
it("单镜任务收片即保存审片结果，输入台词决定是否检测多余人声",async()=>{
    const source=createCanvasNode(T.Video,position,{});
    const row=createStoryboardRow(1,{id:"r",videoNodeId:source.id,dialogue:"（无）",durationSeconds:5});
    const script=createCanvasNode(T.Script,position,{storyboard:{rows:[row],referenceNodeIds:[],visibleColumns:[]}});
    assert.deepEqual(reviewShotsForNode(source,[script]),[{id:"r",frames:120,hasDialogue:false}]);
    const review=report(["r"],0);
    const result=await buildGenerationTaskNodeResult(source,task("single",review),[source],media);
    assert.deepEqual(result.metadata?.t8Review,review);
    assert.equal(result.metadata?.storageKey,"resource:single");
});
it("质检使用持久化原图和台词，并仅在开启时间卡时传入 48 帧排除范围",()=>{
    const actor=createCanvasNode(T.Image,position,{storageKey:"resource:owned-image"});
    const sheet=createCanvasNode(T.Image,position,{characterSheetSourceId:actor.id,storageKey:"resource:sheet"});
    const rows=[1,2].map(i=>({...createStoryboardRow(i,{id:"r"+i,videoMotionPrompt:"动作",dialogue:"小满：等等",characters:[{characterName:"小满",characterImageNodeId:sheet.id}]}),transition:"time_jump" as const}));
    const script=createCanvasNode(T.Script,position,{storyboard:{rows,referenceNodeIds:[],visibleColumns:[]}});
    const owner=createCanvasNode(T.Video,position,{});
    const timeline={...continuityPlan(rows,rows.map(r=>r.id),[141,102]),timeJumpCards:true};
    owner.metadata!.continuityJob={scriptId:script.id,outputIds:[owner.id,"b"],timeline};
    const shots=reviewShotsForNode(owner,[actor,sheet,script]);
    assert.equal("cardFrames" in shots[0],false);
    assert.equal("cardFrames" in shots[1] && shots[1].cardFrames,48);
    assert.equal(shots[1].dialogue,"小满：等等");
    assert.deepEqual(shots[1].references,[{name:"小满",imageId:"owned-image"}]);
});
it("四镜分别收片、时间线正常可用，重生成只更新目标镜的审片",async()=>{
    const rows=[1,2,3,4].map(i=>createStoryboardRow(i,{id:"r"+i,videoMotionPrompt:"镜头"+i,dialogue:i===3?"小满：等我":"无台词"}));
    const ids=rows.map(r=>r.id);
    const frameCounts=[362,323,323,323];
    const script=createCanvasNode(T.Script,position,{storyboard:{rows,referenceNodeIds:[],visibleColumns:[]}});
    const owner=createCanvasNode(T.Video,position,{model:"local:iv2"});
    const image=createCanvasNode(T.Image,position,{storageKey:"resource:ref"});
    const timeline={...continuityPlan(rows,ids,frameCounts),firstFrameNodeId:image.id};
    const outputIds=[owner.id,"b","c","d"];
    owner.metadata!.continuityJob={scriptId:script.id,outputIds,timeline,images:[{id:image.id,type:"image/png",name:"ref",dataUrl:"",storageKey:"resource:ref"}]};
    assert.deepEqual(reviewShotsForNode(owner,[script]).map(s=>[s.frames,s.hasDialogue]),[[362,false],[323,false],[323,true],[323,false]]);
    const completed=await buildGenerationTaskNodeResult(owner,task("full",report(ids)),[owner],media);
    const delivered=materializeContinuity([script,image,completed]);
    const clip=(nodes:typeof delivered,i:number)=>nodes.find(n=>n.id===outputIds[i])!;
    for(let i=0;i<4;i++) assert.deepEqual(clip(delivered,i).metadata!.t8Review?.shots.map(s=>s.id),[ids[i]]);
    assert.equal(clip(delivered,2).metadata!.t8Review?.status,"warning");
    assert.equal(clip(delivered,1).metadata!.t8Review?.status,"ok");
    assert.equal(buildTimelineFromNodes(delivered).clips.length,4);
    const runner=makeRevisionNode(delivered,script.id,{rowId:ids[2],prompt:"调整镜头"});
    const revised=await buildGenerationTaskNodeResult(runner,task("revised",report(ids,0)),[runner],media);
    const next=materializeContinuity([...delivered,revised]);
    assert.equal(clip(next,2).metadata!.t8Review?.status,"ok");
    for(const i of [0,1,3]) assert.deepEqual(clip(next,i).metadata!.t8Review,clip(delivered,i).metadata!.t8Review);
});
