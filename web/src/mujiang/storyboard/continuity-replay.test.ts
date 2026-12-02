import { describe,it } from "node:test";
import assert from "node:assert/strict";
import { createCanvasNode,createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { buildTimelineFromNodes } from "@/lib/timeline/timeline-build";
import { CanvasNodeType as T } from "@/types/canvas";
import { continuityPlan,materializeContinuity } from "./continuity";
import { makeRevisionNode } from "./continuity-replay";

function scene() {
    const rows = [1,2,3].map(i => ({...createStoryboardRow(i),videoMotionPrompt:"镜头"+i}));
    const ids=rows.map(r=>r.id);
    const script=createCanvasNode(T.Script,{x:0,y:0},{storyboard:{rows,referenceNodeIds:[],visibleColumns:["shotNumber"]}});
    const image=createCanvasNode(T.Image,{x:0,y:0},{storageKey:"resource:old",content:"/api/resources/old/file"});
    const owner=createCanvasNode(T.Video,{x:0,y:0},{model:"local:iv2",status:"success",storageKey:"resource:original",content:"old.mp4",durationMs:16208});
    const timeline={...continuityPlan(rows,ids,[141,124,124]),rootSeed:938419,firstFrameNodeId:image.id};
    owner.metadata!.continuityJob={scriptId:script.id,outputIds:[owner.id,"b","c"],timeline,
        images:[{id:image.id,type:"image/png",name:"old",dataUrl:"",storageKey:"resource:old"}]};
    return {nodes:materializeContinuity([script,image,owner]),script,ids,owner,image};
}

describe("重生成一镜",()=>{
    it("保留原种子、帧数和未改镜的提示词，收片仅替换目标 clip，已有剪辑仍指向同一节点",()=>{
        const {nodes,script,ids,owner}=scene();
        const before=buildTimelineFromNodes(nodes);
        const target=nodes.find(n=>n.id==="b")!;
        const stage=makeRevisionNode(nodes,script.id,{rowId:ids[1],prompt:"换成跟拍"});
        const job=stage.metadata!.continuityJob!;
        assert.equal(job.timeline.rootSeed,938419);
        assert.deepEqual(job.timeline.shots.map(s=>[s.prompt,s.frames,s.contextFrames]),[["镜头1",141,0],["换成跟拍",124,22],["镜头3",124,22]]);
        const pending=[...nodes,stage];
        assert.equal(materializeContinuity(pending),pending);
        Object.assign(stage.metadata!,{status:"success",content:"new.mp4",storageKey:"resource:new",durationMs:16208});
        const next=materializeContinuity(pending);
        assert.equal(next.find(n=>n.id===target.id)?.metadata?.storageKey,"resource:new");
        assert.equal(next.find(n=>n.id===owner.id)?.metadata?.storageKey,"resource:original");
        assert.equal(next.find(n=>n.id==="c"),nodes.find(n=>n.id==="c"));
        assert.deepEqual(buildTimelineFromNodes(next).clips,before.clips);
        assert.equal(materializeContinuity(next),next);
        const following=makeRevisionNode(next,script.id,{rowId:ids[2],prompt:"再改第三段"});
        assert.equal(following.metadata!.continuityJob!.timeline.shots[1].prompt,"换成跟拍");
    });
    it("更换后镜参考图时保存其他镜头的源，包括图片节点覆盖后的旧资源",()=>{
        const {nodes,script,ids,image}=scene();
        image.metadata!.storageKey="resource:changed";
        const stage=makeRevisionNode(nodes,script.id,{rowId:ids[2],prompt:"镜头3",replacements:{0:image.id}});
        const job=stage.metadata!.continuityJob!;
        assert.deepEqual(job.images!.map(r=>r.storageKey),["resource:old","resource:changed"]);
        assert.equal(job.timeline.firstFrameNodeId,image.id);
        assert.deepEqual(job.timeline.shots[2].referenceNodeIds,[job.images![1].id]);
        assert.notEqual(job.images![1].id,image.id);
    });
    it("运行中的同序列禁止重复提交，目标已有新资源时不覆盖",()=>{
        const {nodes,script,ids}=scene();
        const edit={rowId:ids[2],prompt:"修改"};
        const stage=makeRevisionNode(nodes,script.id,edit);
        assert.throws(()=>makeRevisionNode([...nodes,stage],script.id,edit),/已有重生成任务/);
        const changed=nodes.find(n=>n.id==="c")!;
        changed.metadata!.storageKey="resource:manual";
        Object.assign(stage.metadata!,{status:"success",content:"new",storageKey:"resource:late"});
        const result=materializeContinuity([...nodes,stage]);
        assert.equal(result.find(n=>n.id==="c"),changed);
        assert.match(result.at(-1)!.title,/已变更/);
    });
});

it("仅替换选定的一个图槽，不移动同镜、后镜共用的其他图片",()=>{
    const {nodes,script,ids,owner,image} = scene();
    const original=nodes.find(n=>n.id===owner.id)!.metadata!.continuityJob!;
    original.timeline.shots[1].referenceNodeIds=["second","third"];
    original.timeline.shots[2].referenceNodeIds=["third"];
    for(const id of ["second","third"]) original.images!.push({id,name:id,type:"image/png",storageKey:"resource:"+id,dataUrl:""});
    const replacement=createCanvasNode(T.Image,{x:0,y:0},{storageKey:"resource:replacement"});
    const replay=makeRevisionNode([...nodes,replacement],script.id,{rowId:ids[1],prompt:"镜头2",replacements:{0:replacement.id}}).metadata!.continuityJob!;
    assert.deepEqual(replay.timeline.imageSlotNodeIds,[image.id,replacement.id,"third"]);
    assert.deepEqual(replay.timeline.shots[1].referenceNodeIds,[replacement.id,"third"]);
    assert.deepEqual(replay.timeline.shots[2],original.timeline.shots[2]);
});

it("一次确认替换首帧和多个参考槽，共用原图、结尾锚点和其他镜头仍读原快照",()=>{
    const {nodes,script,ids,owner,image}=scene();
    const original=nodes.find(n=>n.id===owner.id)!.metadata!.continuityJob!;
    original.timeline.shots[0].referenceNodeIds=["costume","place"];
    original.timeline.shots[1].referenceNodeIds=["costume"];
    original.timeline.shots[2].endAnchorNodeId="place";
    for(const id of ["costume","place"]) original.images!.push({id,name:id,type:"image/png",storageKey:"resource:"+id,dataUrl:""});
    const before=JSON.stringify(original);
    const newImages=["lead","card","room"].map(id=>({...createCanvasNode(T.Image,{x:0,y:0},{storageKey:"resource:"+id}),id}));
    newImages[1].title="主角_四视图";
    const edit={rowId:ids[0],prompt:"镜头1",replacements:{[-1]:"lead",0:"card",1:"room"}};
    const replay=makeRevisionNode([...nodes,...newImages],script.id,edit).metadata!.continuityJob!;
    assert.equal(replay.timeline.firstFrameNodeId,"lead");
    assert.deepEqual(replay.timeline.shots[0].referenceNodeIds,["card","room"]);
    assert.deepEqual(replay.timeline.shots.slice(1),original.timeline.shots.slice(1));
    assert.deepEqual(replay.timeline.firstPanelNodeIds,["card"]);
    for(const id of ["costume","place"]) assert.ok(replay.images!.some(ref=>ref.id===id&&ref.storageKey==="resource:"+id));
    assert.throws(()=>makeRevisionNode([...nodes,...newImages],script.id,{...edit,replacements:{0:"card",1:"missing"}}),/已保存/);
    assert.equal(JSON.stringify(original),before);
    assert.equal(original.timeline.firstFrameNodeId,image.id);
});

it("旧连续段仅凭原首帧的已存资源即可重跑，成功时连同画面尺寸和音轨标志替换第一镜",()=>{
    const {nodes,script,ids,owner,image}=scene();
    const first=nodes.find(n=>n.id===owner.id)!;
    delete first.metadata!.continuityJob!.images;
    first.metadata!.references=["resource:old"];
    image.metadata!.storageKey="resource:elsewhere";
    const stage=makeRevisionNode(nodes,script.id,{rowId:ids[0],prompt:"修改首镜"});
    assert.equal(stage.metadata!.continuityJob!.images?.[0].storageKey,"resource:old");
    Object.assign(stage.metadata!,{status:"loading",content:"new",storageKey:"resource:new",hasAudio:true,naturalWidth:1280,naturalHeight:720});
    const pending=[...nodes,stage];
    assert.equal(materializeContinuity(pending),pending);
    stage.metadata!.status="success";
    const next=materializeContinuity(pending);
    const updated=next.find(n=>n.id===owner.id)!;
    assert.equal(updated.metadata!.naturalWidth,1280);
    assert.equal(updated.metadata!.hasAudio,true);
    assert.equal(updated.metadata!.continuityJob!.timeline.shots[0].prompt,"修改首镜");
    assert.equal(next.find(n=>n.id==="b")!.metadata!.storageKey,"resource:original");
});
