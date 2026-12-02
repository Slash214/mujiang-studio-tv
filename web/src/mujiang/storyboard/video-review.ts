import { canvasNodeResourceId } from "@/lib/canvas/canvas-resource-id";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";

export type SegmentReview = {
    id: string;
    startSeconds: number;
    endSeconds: number;
    contactSheetUrl?: string;
    sceneCuts: number[];
    speechDetected?: boolean;
    warnings: string[];
    boundaryCut?: boolean;
    qualityChecks?: { kind:string; status:string; detail:string }[];
};
export type VideoReview = { status: "ok" | "warning"; shots: SegmentReview[] };

export function reviewForSegment(review: VideoReview | undefined, id: string): VideoReview | undefined {
    const shot = review?.shots.find(s => s.id === id);
    if (!shot) return undefined;
    return { status:shot.warnings.length ? "warning" : "ok", shots:[shot] };
}

function hasDialogue(text: string | undefined) {
    return !!text?.trim() && !/^(?:无[。.]?|无(?:台词|对白|对话|人声)[。.]?|（无）|\(无\)|none|no dialogue|[-—]+)$/iu.test(text.trim());
}

function reviewInputs(row: StoryboardRow | undefined, nodes:readonly CanvasNodeData[]) {
    if (!row) return {};
    const transition = (row as StoryboardRow & {transition?:string}).transition;
    const cast = row.characters ?? [];
    const references = cast.map(c => {
        const bound = nodes.find(n=>n.id===c.characterImageNodeId) ?? nodes.find(n => row.assetBindings?.some(b=>b.role==="character" && b.nodeId===n.id)
            && n.title.replace(/^角色[_·\s-]*/u,"").replace(/[_·\s-]*(全身图|半身像|定妆图|四视图)$/u,"").trim()===c.characterName.trim());
        const original = bound?.metadata?.characterSheetSourceId && nodes.find(n=>n.id===bound.metadata?.characterSheetSourceId);
        const actor = original || bound;
        const voice = nodes.find(n=>row.assetBindings?.some(b=>b.role==="audio" && b.nodeId===n.id) &&
            [`音色_${c.characterName}`,`${c.characterName}_音色`,`声音样本_${c.characterName}`].includes(n.title));
        return {name:c.characterName,...(actor && {imageId:canvasNodeResourceId(actor)}),...(voice && {voiceId:canvasNodeResourceId(voice)})};
    });
    return {...(transition && {transition}),...(hasDialogue(row.dialogue) && {dialogue:row.dialogue}),...(references.length && {references})};
}

export function reviewShotsForNode(source: CanvasNodeData | undefined, nodes: readonly CanvasNodeData[]) {
    if (!source) return [];
    const job = source.metadata?.continuityJob;
    if (job) {
        const rows = nodes.find(n => n.id === job.scriptId)?.metadata?.storyboard?.rows || [];
        return job.timeline.shots.map((shot,index) => {
            const row = rows.find(r => r.id === shot.id);
            const inputs=reviewInputs(row,nodes);
            const hasCard = index > 0 && (job.timeline as typeof job.timeline & {timeJumpCards?:boolean}).timeJumpCards && inputs.transition==="time_jump";
            return {id:shot.id,frames:shot.endFrame-shot.startFrame,...inputs,...(hasCard && {cardFrames:48}),hasDialogue:row ? hasDialogue(row.dialogue) : undefined};
        });
    }
    const row = nodes.flatMap(n => n.metadata?.storyboard?.rows || []).find(r => r.videoNodeId === source.id);
    if (!row) return [];
    return [{id:row.id,...reviewInputs(row,nodes),frames:Math.max(1, Math.round((row.durationSeconds || 1) * 24)),hasDialogue:hasDialogue(row.dialogue)}];
}

export function videoReviewProviderOptions(source: CanvasNodeData | undefined, nodes: readonly CanvasNodeData[]) {
    const timeline = source?.metadata?.continuityJob?.timeline;
    const reviewShots = reviewShotsForNode(source,nodes);
    return timeline || reviewShots.length ? {providerOptions:{"mujiang-comfyui":{...(timeline && {timeline}), reviewShots}}} : {};
}
