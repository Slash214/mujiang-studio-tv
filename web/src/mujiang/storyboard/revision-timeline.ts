import type { TimelineProject } from "@/types/timeline";
import type { CanvasNodeData } from "@/types/canvas";
import { continuityClipTiming } from "./continuity";

// A persisted edit can have trimmed or repeated uses of the target source.
// Keep the trims relative to its original shot, ripple on the same track only.
export function revisionTimeline(timeline:TimelineProject,before:CanvasNodeData[],after:CanvasNodeData[]) {
    const old=new Map(before.map(n=>[n.id,n]));
    const revised=new Map(after.filter(n=>n.metadata?.continuityRange && old.get(n.id)?.metadata?.continuityRange &&
        old.get(n.id)?.metadata?.storageKey!==n.metadata?.storageKey).map(n=>[n.id,n]));
    if(!revised.size)return timeline;
    const deltas=new Map<string,{at:number;delta:number}[]>();
    const clips=timeline.clips.map(clip=>{
        const source=revised.get(clip.nodeId);
        if(!source || clip.directMedia || clip.kind!=="video")return clip;
        const prior=continuityClipTiming(old.get(source.id)!,0), next=continuityClipTiming(source,0);
        if(prior.sourceStartMs===next.sourceStartMs && prior.durationMs===next.durationMs)return clip;
        const inTrim=Math.max(0,(clip.sourceStartMs??0)-prior.sourceStartMs);
        const outTrim=Math.max(0,prior.durationMs-inTrim-clip.durationMs);
        const inPoint=Math.min(inTrim,next.durationMs-1);
        const durationMs=Math.max(1,next.durationMs-inPoint-outTrim);
        if(durationMs!==clip.durationMs){
            const changes=deltas.get(clip.trackId)??[];
            changes.push({at:clip.startMs+clip.durationMs,delta:durationMs-clip.durationMs});
            deltas.set(clip.trackId,changes);
        }
        return {...clip,durationMs,sourceStartMs:next.sourceStartMs+inPoint,sourceDurationMs:next.sourceDurationMs};
    });
    if(clips.every((c,i)=>c===timeline.clips[i]))return timeline;
    const shifted=clips.map(clip=>{
        const shift=(deltas.get(clip.trackId)??[]).reduce((sum,c)=>sum+(c.at<=clip.startMs?c.delta:0),0);
        return shift ? {...clip,startMs:clip.startMs+shift}:clip;
    });
    return {...timeline,clips:shifted,durationMs:Math.max(0,...shifted.map(c=>c.startMs+c.durationMs))};
}
