import type { CanvasNodeData } from "@/types/canvas";

export type SegmentReview = {
    id: string;
    startSeconds: number;
    endSeconds: number;
    contactSheetUrl?: string;
    sceneCuts: number[];
    speechDetected?: boolean;
    warnings: string[];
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

export function reviewShotsForNode(source: CanvasNodeData | undefined, nodes: readonly CanvasNodeData[]) {
    if (!source) return [];
    const job = source.metadata?.continuityJob;
    if (job) {
        const rows = nodes.find(n => n.id === job.scriptId)?.metadata?.storyboard?.rows || [];
        return job.timeline.shots.map(shot => {
            const row = rows.find(r => r.id === shot.id);
            return {id:shot.id,frames:shot.endFrame-shot.startFrame,hasDialogue:row ? hasDialogue(row.dialogue) : undefined};
        });
    }
    const row = nodes.flatMap(n => n.metadata?.storyboard?.rows || []).find(r => r.videoNodeId === source.id);
    if (!row) return [];
    return [{id:row.id,frames:Math.max(1, Math.round((row.durationSeconds || 1) * 24)),hasDialogue:hasDialogue(row.dialogue)}];
}

export function videoReviewProviderOptions(source: CanvasNodeData | undefined, nodes: readonly CanvasNodeData[]) {
    const timeline = source?.metadata?.continuityJob?.timeline;
    const reviewShots = reviewShotsForNode(source,nodes);
    return timeline || reviewShots.length ? {providerOptions:{"mujiang-comfyui":{...(timeline && {timeline}), reviewShots}}} : {};
}
