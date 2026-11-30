import {describe, expect, it} from "bun:test";
import {adjacentShots, continuityClipTiming, continuityPlan, materializeContinuity} from "./continuity";
import {buildTimelineFromNodes} from "@/lib/timeline/timeline-build";
import {createCanvasNode,createStoryboardRow} from "@/lib/canvas/canvas-project-domain";
import {CanvasNodeType} from "@/types/canvas";

const rows = [1,2,3].map(i=>createStoryboardRow(i,{id:"s"+i, videoMotionPrompt:"镜头 "+i}));
const ids = rows.map(row=>row.id);

describe("连续段分镜交付",()=>{
    it("按分镜表顺序下发精确帧数并拒绝跳镜和超长",()=>{
        expect(adjacentShots(rows,["s3","s2"]).map(row=>row.id)).toEqual(["s2","s3"]);
        expect(()=>adjacentShots(rows,["s1","s3"])).toThrow("相邻");
        expect(()=>continuityPlan(rows,ids,[345,102,102])).toThrow("拆段");
        const plan = continuityPlan(rows,ids,[141,102,102]);
        expect(plan.shots.map(s=>[s.startFrame,s.endFrame,s.contextFrames])).toEqual([[0,141,0],[141,243,39],[243,345,39]]);
    });
    it("成功后将同一资源回填各镜并按帧切分时间线，刷新重复处理不会增加节点",()=>{
        const script = createCanvasNode(CanvasNodeType.Script,{x:100,y:100},{storyboard:{rows,referenceNodeIds:[],visibleColumns:["shotNumber"]}});
        const owner = createCanvasNode(CanvasNodeType.Video,{x:300,y:100},{});
        const outputIds = [owner.id,"node2","node3"];
        owner.metadata = {continuityJob:{scriptId:script.id,outputIds,timeline:continuityPlan(rows,ids,[141,102,102])}};
        const pending = [script,owner];
        expect(materializeContinuity(pending)).toBe(pending);
        owner.metadata = {...owner.metadata,status:"success",content:"/resource/clip",storageKey:"resource:complete",durationMs:14375};
        const delivered = materializeContinuity(pending);
        expect(delivered[0].metadata?.storyboard?.rows.map(r=>r.videoNodeId)).toEqual(outputIds);
        expect(delivered.slice(1).map(n=>n.metadata?.storageKey)).toEqual(Array(3).fill("resource:complete"));
        const expected = [[0,5875],[5875,4250],[10125,4250]];
        expect(buildTimelineFromNodes(delivered).clips.map(c=>[c.sourceStartMs,c.durationMs])).toEqual(expected);
        expect(delivered.slice(1).map(n=>{const c=continuityClipTiming(n,4000);return [c.sourceStartMs,c.durationMs]})).toEqual(expected);
        expect(materializeContinuity(delivered)).toBe(delivered);
    });
});
