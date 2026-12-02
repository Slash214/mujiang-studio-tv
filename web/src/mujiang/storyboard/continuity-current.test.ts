import { it } from "node:test";
import assert from "node:assert/strict";
import { createCanvasNode,createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { buildTimelineFromNodes } from "@/lib/timeline/timeline-build";
import { CanvasNodeType as T } from "@/types/canvas";
import { continuityPlan, materializeContinuity } from "./continuity";
import { bindingSignature, captureRows, revisionDifferences } from "./continuity-current";
import { makeRevisionNode, savedSequence } from "./continuity-replay";
import { revisionTimeline } from "./revision-timeline";

function base() {
    const pos={x:0,y:0};
    const refs=["old","new"].map(id=>({...createCanvasNode(T.Image,pos,{storageKey:"resource:"+id}),id}));
    const rows=[1,2,3].map(i=>createStoryboardRow(i,{id:"r"+i,videoMotionPrompt:"拍摄"+i,durationSeconds:5,assetBindings:[{role:"character",nodeId:"old",priority:1}]}));
    const script=createCanvasNode(T.Script,pos,{storyboard:{rows,referenceNodeIds:[],visibleColumns:[]}});
    const owner=createCanvasNode(T.Video,pos,{model:"local:iv2",status:"success",content:"old.mp4",storageKey:"resource:base"});
    const ids=rows.map(r=>r.id);
    const timeline=continuityPlan(rows,ids,[141,124,124],{byShot:new Map(ids.map(id=>[id,["old"]]))});
    owner.metadata!.continuityJob={scriptId:script.id,outputIds:[owner.id,"middle","last"],timeline,storyboardInputs:captureRows(script,rows,refs,[]),
        images:[{id:"old",name:"旧图",type:"image/png",dataUrl:"",storageKey:"resource:old"}]};
    const nodes=materializeContinuity([script,...refs,owner]);
    const live=nodes.find(n=>n.id===script.id)!;
    const job=savedSequence(nodes,script.id,"r2")!.job;
    return {nodes,script:live,job,rows:live.metadata!.storyboard!.rows};
}
it("读取所选行全部变化；新完整片只替换目标，时间线已有剪点随目标时长移动",()=>{
    const {nodes,script,job,rows}=base();
    assert.deepEqual(revisionDifferences(job,script,nodes,[]).map(v=>v.changes),[[],[],[]]);
    rows[1].videoMotionPrompt="玻璃门外跟拍";rows[1].durationSeconds=9;rows[1].assetBindings=[{role:"prop",nodeId:"new",priority:1}];
    const diff=revisionDifferences(job,script,nodes,[])[1];
    assert.deepEqual(diff.changes,["提示词","时长","绑定"]);
    const runner=makeRevisionNode(nodes,script.id,{rowId:"r2",prompt:"忽略",useCurrent:true,expectedCurrent:JSON.stringify(diff.current)});
    const timeline=runner.metadata!.continuityJob!.timeline;
    assert.equal(timeline.shots[1].frames,diff.frames);
    assert.equal(timeline.shots[1].prompt,rows[1].videoMotionPrompt);
    assert.deepEqual(timeline.shots[1].referenceNodeIds,["new"]);
    assert.deepEqual(timeline.shots[2].referenceNodeIds,["old"]);
    assert.equal(timeline.shots[2].startFrame,timeline.shots[1].endFrame);
    const editor=buildTimelineFromNodes(nodes);
    const previous=editor.clips.find(c=>c.nodeId==="middle")!;
    previous.sourceStartMs=(previous.sourceStartMs??0)+100;previous.durationMs-=250;
    Object.assign(runner.metadata!,{status:"success",storageKey:"resource:replacement",content:"new.mp4",durationMs:timeline.shots.at(-1)!.endFrame/24*1000});
    const updated=materializeContinuity([...nodes,runner]);
    const result=revisionTimeline(editor,nodes,updated);
    const edited=result.clips.find(c=>c.nodeId==="middle")!;
    assert.equal(edited.sourceStartMs,previous.sourceStartMs);
    assert.equal(edited.durationMs,Math.round(timeline.shots[1].endFrame/24*1000)-Math.round(timeline.shots[1].startFrame/24*1000)-250);
    const last=nodes.find(n=>n.id==="last")!,next=updated.find(n=>n.id==="last")!;
    assert.deepEqual(last.metadata,next.metadata);
    assert.ok(result.clips.find(c=>c.nodeId==="last")!.startMs>editor.clips.find(c=>c.nodeId==="last")!.startMs);
});
it("按当前绑定全部替换仅修改目标镜图片，不采用本镜时长、文案或其他镜的变动",()=>{
    const {nodes,script,job,rows}=base();
    rows[1].durationSeconds=10;
    rows[1].videoMotionPrompt="尚未确认的新文案";
    rows[0].videoMotionPrompt="其他镜的改动";
    rows[1].assetBindings=[{role:"character",nodeId:"new",priority:20},{role:"prop",nodeId:"old",priority:10}];
    const current=revisionDifferences(job,script,nodes,[])[1].current!;
    const edit={rowId:"r2",prompt:job.timeline.shots[1].prompt,currentBindings:bindingSignature(current)};
    const replay=makeRevisionNode(nodes,script.id,edit).metadata!.continuityJob!;
    assert.deepEqual(replay.timeline.shots[1].referenceNodeIds,current.refs);
    assert.equal(current.refs.length,2);
    assert.deepEqual(replay.storyboardInputs?.r2.refs,current.refs);
    assert.equal(replay.storyboardInputs?.r2.seconds,job.storyboardInputs?.r2.seconds);
    assert.equal(replay.timeline.shots[1].frames,job.timeline.shots[1].frames);
    assert.equal(replay.timeline.shots[1].prompt,job.timeline.shots[1].prompt);
    assert.deepEqual(replay.timeline.shots[0],job.timeline.shots[0]);
    assert.deepEqual(replay.timeline.shots[2],job.timeline.shots[2]);
    nodes.find(n=>n.id==="new")!.metadata!.storageKey="resource:changed-after-confirm";
    assert.throws(()=>makeRevisionNode(nodes,script.id,edit),/绑定已更新/);
});

it("区分同图角色与优先级的变动和只展示的动作参考",()=>{
    const {nodes,script,job,rows}=base();
    rows[1].assetBindings[0]={...rows[1].assetBindings[0],role:"prop",priority:7};
    const diff=revisionDifferences(job,script,nodes,[])[1];
    assert.deepEqual(diff.changes,["绑定"]);
    assert.equal(diff.current?.bindings?.[0]?.priority,7);
    rows[1].assetBindings[0]={...rows[1].assetBindings[0],role:"character",priority:1};
    rows[1].assetBindings.push({nodeId:"new",role:"motion",priority:0});
    const withMotion=revisionDifferences(job,script,nodes,[])[1];
    assert.deepEqual(withMotion.changes,[]);
    assert.deepEqual(withMotion.current?.refs,["old"]);
});
it("旧任务缺少原始行快照时，不把编译后的提示词当成改过原文的证据",()=>{
    const {nodes,script,job}=base();
    delete job.storyboardInputs;
    job.timeline.shots[1].prompt="Previously compiled English prompt";
    assert.ok(!revisionDifferences(job,script,nodes,[])[1].changes.includes("提示词"));
});
it("多镜差异或确认后再次编辑时拒绝代用旧确认",()=>{
    const {nodes,script,job,rows}=base();
    rows[1].durationSeconds=7;
    const current=revisionDifferences(job,script,nodes,[])[1].current;
    const edit={rowId:"r2",prompt:"",useCurrent:true,expectedCurrent:JSON.stringify(current)};
    rows[1].durationSeconds=11;
    assert.throws(()=>makeRevisionNode(nodes,script.id,edit),/重新确认/);
    rows[2].videoMotionPrompt="另一个修改";
    assert.throws(()=>makeRevisionNode(nodes,script.id,edit),/生成连续段/);
});

it("修订子镜头时使用确认的机位图顺序、切点和连续性，并同步中段导出帧数",()=>{
    const {nodes,script,job,rows}=base();
    rows[1].durationSeconds=8;
    rows[1].continuity={start:"at gate",end:"inside"};
    rows[1].subShots=[{id:"cut-a",startSec:0,shotSize:"WS",camera:"door",action:"enter",angleRefNodeId:"new"},
        {id:"cut-b",startSec:2.25,shotSize:"CU",camera:"left",action:"stop"}];
    const diff=revisionDifferences(job,script,nodes,[])[1];
    const runner=makeRevisionNode(nodes,script.id,{rowId:"r2",prompt:"unused",useCurrent:true,expectedCurrent:JSON.stringify(diff.current)});
    const shot=runner.metadata!.continuityJob!.timeline.shots[1];
    assert.deepEqual(shot.referenceNodeIds,["new","old"]);
    assert.match(shot.prompt,/At 00:02.250, the camera cuts to CU/);
    assert.match(shot.prompt,/<Picture 1> is the camera angle for \[Shot 1\]/);
    assert.match(shot.prompt,/End: inside/);
    assert.equal(shot.exportFrames,shot.frames-5);
});
