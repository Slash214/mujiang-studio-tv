import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {hasIncompleteContinuityRun, nearestDisplayFrames, adjacentShots, continuityClipTiming, continuityPlan, materializeContinuity} from "./continuity";
import {buildTimelineFromNodes} from "@/lib/timeline/timeline-build";
import {createCanvasNode,createStoryboardRow} from "@/lib/canvas/canvas-project-domain";
import {CanvasNodeType} from "@/types/canvas";

import { automaticCuts, groupsAtCuts, moveFirstShotBack } from "./continuity-groups";

const rows = [1,2,3].map(i=>createStoryboardRow(i,{id:"s"+i, videoMotionPrompt:"镜头 "+i}));
const ids = rows.map(row=>row.id);

describe("连续段分镜交付",()=>{
    it("跳时卡随目标分镜交付，无关地点只切镜",()=>{
        const cuts=rows.map((row,index)=>({...row,transition: (["continuous","time_jump","location_change"] as const)[index]}));
        const plan=continuityPlan(cuts,ids,[124,124,124]);
        assert.equal(plan.timeJumpCards,true);
        assert.deepEqual(plan.shots.map(s=>[s.startFrame,s.endFrame,s.contextFrames]),[[0,124,0],[124,296,0],[296,420,0]]);
    });
    it("按分镜表顺序下发精确帧数并拒绝跳镜和超长",()=>{
        assert.deepEqual(adjacentShots(rows,["s3","s2"]).map(row=>row.id), ["s2","s3"]);
        assert.throws(()=>adjacentShots(rows,["s1","s3"]), /相邻/);
        assert.throws(()=>continuityPlan(rows,ids,[363,102,102]), /采样帧数/);
        const four = [...rows,createStoryboardRow(4,{id:"s4",videoMotionPrompt:"结尾"})];
        const all = continuityPlan(four,four.map(row => row.id),[362,328,328,328]);
        assert.equal(all.shots.at(-1)?.endFrame,1336);
        const plan = continuityPlan(rows,ids,[141,124,124]);
        assert.deepEqual(plan.shots.map(s=>[s.startFrame,s.endFrame,s.contextFrames]), [[0,141,0],[141,260,22],[260,384,22]]);
    });
    it("成功后将同一资源回填各镜并按帧切分时间线，刷新重复处理不会增加节点",()=>{
        const script = createCanvasNode(CanvasNodeType.Script,{x:100,y:100},{storyboard:{rows,referenceNodeIds:[],visibleColumns:["shotNumber"]}});
        const owner = createCanvasNode(CanvasNodeType.Video,{x:300,y:100},{});
        const outputIds = [owner.id,"node2","node3"];
        owner.metadata = {continuityJob:{scriptId:script.id,outputIds,timeline:continuityPlan(rows,ids,[141,124,124])}};
        const pending = [script,owner];
        assert.equal(materializeContinuity(pending), pending);
        owner.metadata = {...owner.metadata,status:"success",content:"/resource/clip",storageKey:"resource:complete",durationMs:16208};
        const delivered = materializeContinuity(pending);
        assert.deepEqual(delivered[0].metadata?.storyboard?.rows.map(r=>r.videoNodeId), outputIds);
        assert.deepEqual(delivered.slice(1).map(n=>n.metadata?.storageKey), Array(3).fill("resource:complete"));
        const expected = [[0,5875],[5875,4958],[10833,5167]];
        assert.deepEqual(buildTimelineFromNodes(delivered).clips.map(c=>[c.sourceStartMs,c.durationMs]), expected);
        assert.deepEqual(delivered.slice(1).map(n=>{const c=continuityClipTiming(n,4000);return [c.sourceStartMs,c.durationMs]}), expected);
        assert.equal(materializeContinuity(delivered), delivered);
    });
});

it("groups long selections by bound scene and four-shot capacity, including a one-shot tail", () => {
    const board = Array.from({length: 10}, (_, n) => createStoryboardRow(n+1,{
        id: "s"+(n+1), videoMotionPrompt: "shot "+(n+1), durationSeconds: 6,
        assetBindings: [{nodeId: n < 5 ? "shop" : "street", role:"environment",priority:90}],
    }));
    const ids = board.map(r=>r.id);
    const cuts = automaticCuts(board,[]);
    assert.deepEqual(cuts.map(c=>c.reason),["满 4 镜","换场：shop → street","满 4 镜"]);
    const groups = groupsAtCuts(board,ids,cuts.map(c=>c.rowId));
    assert.deepEqual(groups.map(g=>g.map(r=>r.shotNumber)), [[1,2,3,4],[5],[6,7,8,9],[10]]);
    const plans = groups.map(g=>continuityPlan(board,g.map(r=>r.id),g.map((r,i)=>nearestDisplayFrames(r.durationSeconds,i))));
    assert.deepEqual(plans.map(p=>p.shots[0].contextFrames),[0,0,0,0]);
    assert.equal(plans.flatMap(p=>p.shots).length,10);
    assert.deepEqual(automaticCuts(board.slice(3,7),[]).map(c=>c.rowId),["s6"]);
    assert.throws(()=>groupsAtCuts(board,["s1","s3","s4","s5","s6"],[]), /相邻/);
});

it("雷火学徒的窗外景与反打参考留在本批，手动调整后的边界用于提交",()=>{
    const shop="铁匠铺内", street="石板街_雷兽过后", reverse="铁匠铺门口_反打", top="石板街_俯视方位图";
    const bindings=[[shop],[shop],[shop,"石板街"],[shop,reverse],[street,top],[street,top],[street,reverse]];
    const board=bindings.map((refs,i)=>createStoryboardRow(i+1,{id:"s"+(i+1),
        assetBindings:refs.map(nodeId=>({nodeId,role:"environment",priority:90}))}));
    const ids=board.map(row=>row.id);
    const numbers=(cuts: string[])=>groupsAtCuts(board,ids,cuts).map(g=>g.map(r=>r.shotNumber));
    const cuts=automaticCuts(board,[]);
    assert.deepEqual(numbers(cuts.map(c=>c.rowId)),[[1,2,3,4],[5,6,7]]);
    const split=[...cuts,{rowId:"s3",reason:"手动切分"}];
    assert.deepEqual(numbers(split.map(c=>c.rowId)),[[1,2],[3,4],[5,6,7]]);
    const moved=moveFirstShotBack(split,board.slice(2,4));
    assert.deepEqual(numbers(moved.map(c=>c.rowId)),[[1,2,3],[4],[5,6,7]]);
    assert.deepEqual(numbers(moveFirstShotBack(moved,[board[3]]).map(c=>c.rowId)),[[1,2,3,4],[5,6,7]]);
    assert.throws(()=>numbers([]),/最多 4 镜/);
});

it("场景包角度、旧母版关联与交集均保持衔接",()=>{
    const node=(id:string,metadata: Parameters<typeof createCanvasNode>[2])=>({...createCanvasNode(CanvasNodeType.Image,{x:0,y:0},metadata),id,title:id});
    const nodes=[node("master",{scenePack:{packId:"pack",role:"master",label:"店内"}}),
        node("side",{scenePack:{packId:"pack",role:"angle",label:"侧面"}}),node("legacy",{sceneMasterId:"master"})];
    const board=[["master"],["side","window"],["legacy"],["window"],["new"]].map((refs,i)=>createStoryboardRow(i+1,{
        id:"s"+(i+1),assetBindings:refs.map(nodeId=>({nodeId,role:"environment",priority:90}))}));
    assert.deepEqual(automaticCuts(board,nodes),[{rowId:"s5",reason:"满 4 镜"}]);
    assert.deepEqual(automaticCuts(board.slice(2),nodes).map(c=>c.rowId),["s4","s5"]);
});

it("a second click after a partial failure keeps the first completed batch and directs retry to the queue", () => {
    const refs = ["a", "b"].map(id => createCanvasNode(CanvasNodeType.Video,{x:0,y:0},{
        continuityJob: {scriptId:"script", outputIds:[id], timeline:continuityPlan(rows,[id === "a" ? "s1" : "s2"],[141])},
    }));
    const batch = {id:"batch",projectId:"project",sourceNodeId:"script",mode:"storyboard_video" as const,status:"partial_failed" as const,
        createdAt:"",updatedAt:"",items:refs.map((node,i)=>({id:node.id,nodeId:node.id,rowId:String(i),retryCount:0,status:i ? "failed" as const : "succeeded" as const}))};
    assert.equal(hasIncompleteContinuityRun([batch],refs,["s1","s2"]),true);
    assert.equal(hasIncompleteContinuityRun([batch],refs,["s2","s3"]),false);
    assert.equal(hasIncompleteContinuityRun([{...batch,status:"completed"}],refs,["s1","s2"]),false);
});
