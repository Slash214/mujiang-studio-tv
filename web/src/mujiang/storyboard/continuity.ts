import type { CanvasGenerationBatch, CanvasNodeData, CanvasNodeMetadata, StoryboardRow } from "@/types/canvas";
import { deliverRevision } from "./continuity-replay";
import presets from "../../../../plugins/mujiang-comfyui/presets.json";

export const continuityContext = 22;
export const continuityFPS = 24;

export function adjacentShots(rows: StoryboardRow[], selected: string[]) {
    const ids = new Set(selected);
    const ordered = rows.filter(row => ids.has(row.id));
    if (ordered.length < 2 || ordered.length !== ids.size) throw new Error("请选择至少两个相邻分镜");
    const first = rows.indexOf(ordered[0]);
    if (ordered.some((row, i) => rows[first + i] !== row)) throw new Error("连续段只能包含相邻分镜");
    return ordered;
}

export const maxContinuityShots = 4;

// A short selection stays a single sequence, as in the original editor.
// For longer selections, explicit scene bindings mark a new location.
export function continuityGroups(rows: StoryboardRow[], selected: string[]) {
    const ordered = adjacentShots(rows, selected);
    if (ordered.length <= maxContinuityShots) return [ordered];
    const groups: StoryboardRow[][] = [];
    let scene = "";
    for (const row of ordered) {
        const boundScene = JSON.stringify((row.assetBindings || []).filter(binding => binding.role === "environment").map(binding => binding.nodeId).sort());
        const nextScene = boundScene === "[]" ? "" : boundScene;
        let current = groups.at(-1);
        if (!current || current.length === maxContinuityShots || (nextScene && scene && scene !== nextScene)) {
            current = [];
            groups.push(current);
        }
        current.push(row);
        if (nextScene) scene = nextScene;
    }
    return groups;
}

export function hasIncompleteContinuityRun(batches: CanvasGenerationBatch[], nodes: CanvasNodeData[], selected: string[]) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const latest = [...batches].reverse().find(batch => {
        if (batch.mode !== "storyboard_video") return false;
        const previous = batch.items.flatMap(item =>
            byId.get(item.nodeId)?.metadata?.continuityJob?.timeline.shots.map(shot => shot.id) ?? []);
        return previous.length === selected.length && previous.every((id, index) => id === selected[index]);
    });
    return latest?.status === "partial_failed";
}

export function displayFrameOptions(_index: number) {
    return presets.durations.map(({ frames }) => frames);
}

export function nearestDisplayFrames(seconds: number, index: number) {
    const wanted = seconds * continuityFPS;
    return displayFrameOptions(index).reduce((best, frames) =>
        Math.abs(frames - wanted) < Math.abs(best - wanted) ? frames : best);
}

export function directorExportFrames(frames:number, continuousIn:boolean, continuousOut:boolean) {
    // The 22-frame guide moves the incoming segment five frames off the
    // Director's 17-frame cycle. The next guide trims those five tail frames.
    return continuousIn && continuousOut ? frames - continuityContext % 17 : frames;
}

export function continuityPlan(rows: StoryboardRow[], selected: string[], frames: number[], images?: {
    firstFrameNodeId?: string;
    byShot: Map<string, string[]>;
    firstPanelNodeIds?:string[];
}) {
    const ordered = selected.length === 1 ? rows.filter(row => row.id === selected[0]) : adjacentShots(rows, selected);
    if (!ordered.length) throw new Error("未找到连续段分镜");
    if (ordered.length > maxContinuityShots) throw new Error("一次最多生成 4 个连续分镜，请分批提交");
    if (frames.length !== ordered.length) throw new Error("每个分镜都需要选择帧数");
    let cursor = 0;
    const shots = ordered.map((row, index) => {
        const prompt = (row.subShots?.length ? row.subShots.map(cut=>cut.action).join(" ") : row.videoMotionPrompt || row.plotDescription).trim();
        if (!prompt) throw new Error(`镜头 ${row.shotNumber} 缺少视频提示词`);
        if (!displayFrameOptions(index).includes(frames[index])) throw new Error(`镜头 ${row.shotNumber} 的采样帧数不在 H3 档位`);
        const startFrame = cursor;
        const titleFrames = index > 0 && row.transition === "time_jump" ? 2 * continuityFPS : 0;
        const continuousIn = index > 0 && (!row.transition || row.transition === "continuous");
        const next = ordered[index+1];
        const continuousOut = Boolean(next && (!next.transition || next.transition === "continuous"));
        const exportFrames = directorExportFrames(frames[index],continuousIn,continuousOut);
        cursor += titleFrames + exportFrames;
        return { ...(images && {referenceNodeIds: images.byShot.get(row.id) ?? []}), ...(row.endAnchorNodeId && {endAnchorNodeId:row.endAnchorNodeId}), cameraPill:row.cameraPill, transition:row.transition, id: row.id, shotNumber: row.shotNumber, prompt, frames: frames[index], ...(exportFrames !== frames[index] && {exportFrames}), contextFrames: continuousIn ? continuityContext : 0, startFrame, endFrame: cursor };
    });
    return {...(images?.firstPanelNodeIds && {firstPanelNodeIds:images.firstPanelNodeIds}), timeJumpCards: true, version: 2 as const, fps: 24 as const, rootSeed: 42001, ...(images?.firstFrameNodeId && {firstFrameNodeId: images.firstFrameNodeId}), shots};
}

export type ContinuityPlan = Omit<ReturnType<typeof continuityPlan>, "timeJumpCards"> & { timeJumpCards?:boolean; imageSlotNodeIds?:string[] };

export function continuityClipTiming(node: CanvasNodeData, fallbackMs: number) {
    const range = node.metadata?.continuityRange;
    const sourceDurationMs = node.metadata?.durationMs && node.metadata.durationMs > 0 ? Math.round(node.metadata.durationMs) : fallbackMs;
    if (!range) return { sourceStartMs: 0, durationMs: sourceDurationMs, sourceDurationMs };
    const ms = (frame: number) => Math.round(frame * 1000 / continuityFPS);
    return { sourceStartMs: ms(range.startFrame), durationMs: ms(range.endFrame) - ms(range.startFrame), sourceDurationMs: Math.max(sourceDurationMs, ms(range.totalFrames)) };
}

// Publish all shot links together once the normal video delivery has stored the parent artifact.
export function materializeContinuity(nodes: CanvasNodeData[]): CanvasNodeData[] {
    let next = nodes;
    for (const parent of nodes) {
        const job = parent.metadata?.continuityJob;
        if (!job || job.delivered || !parent.metadata?.storageKey || !parent.metadata.content) continue;
        if (job.replay) {
            if (parent.metadata.status === "success") next = deliverRevision(next,parent);
            continue;
        }
        const script = next.find(n => n.id === job.scriptId);
        if (!script?.metadata?.storyboard) continue;
        const totalFrames = job.timeline.shots.at(-1)!.endFrame;
        const byId = new Map(job.timeline.shots.map((shot,index) => [shot.id, {shot,index}]));
        const rows = script.metadata.storyboard.rows.map(row => {
            const match = byId.get(row.id);
            if (!match) return row;
            const {startFrame,endFrame} = match.shot;
            return {...row, videoNodeId: job.outputIds[match.index], continuityRange:{startFrame,endFrame,totalFrames}};
        });
        const children: CanvasNodeData[] = [];
        for (const [i, shot] of job.timeline.shots.entries()) {
            const range = {startFrame:shot.startFrame,endFrame:shot.endFrame,totalFrames};
            const id = job.outputIds[i];
            if (!rows.some(r => r.id === shot.id) || i > 0 && next.some(n => n.id === id)) continue;
            const source = parent.metadata;
            const metadata: CanvasNodeMetadata = i === 0 ? {...source, continuityJob:{...job,delivered:true}} : {
                nodeRole:"result", resultOrigin:"generated", generatedFromNodeId:parent.id, status:"success", workflowKind:"shot",
                storageKey:source.storageKey, content:source.content, durationMs:source.durationMs,
                mimeType:source.mimeType, videoPreview:source.videoPreview,
            };
            children.push({...parent,id,title:`镜头 ${shot.shotNumber} · 连续段`,position:{x:parent.position.x,y:parent.position.y+i*(parent.height+36)},metadata:{...metadata,shotIndex:shot.shotNumber,continuityRange:range}});
        }
        const owner = children.find(child => child.id === parent.id);
        next = next.map(node => node.id === script.id ? {...script,metadata:{...script.metadata, storyboard:{...script.metadata!.storyboard!,rows}}}
            : node.id === parent.id ? owner ?? {...parent,metadata:{...parent.metadata,continuityJob:{...job,delivered:true}}} : node);
        next = [...next,...children.filter(child => child.id !== parent.id)];
    }
    return next;
}
