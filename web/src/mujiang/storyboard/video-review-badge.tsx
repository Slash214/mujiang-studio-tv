import { useState } from "react";
import { AppModal } from "@/components/ui/product/app-modal";
import type { VideoReview } from "./video-review";

export function VideoReviewBadge({ review }: {review?: VideoReview}) {
    const [open,setOpen] = useState(false);
    if (!review?.shots?.length) return null;
    const warnings = review.shots.flatMap(shot => shot.warnings);
    const isSheet = (url?: string) => Boolean(url && /^\/api\/resources\/[\w-]+\/file(?:\?|$)/.test(url));
    const preview = review.shots.find(shot => isSheet(shot.contactSheetUrl))?.contactSheetUrl;
    const incomplete = review.shots.some(s=>s.qualityChecks?.some(q=>q.status==="unscorable"));
    const warned = review.status === "warning" || warnings.length > 0;
    return <>
        <button data-canvas-no-zoom type="button" aria-haspopup="dialog" title={warnings.join("\n") || "查看 12 帧审片图"}
            className={`absolute bottom-2 left-2 z-[var(--node-z-overlay)] flex max-w-[90%] items-center gap-1.5 rounded px-2 py-1 text-left text-xs shadow ${warned ? "bg-amber-300 text-black" : "bg-black/75 text-white"}`}
            onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
            onClick={e=>{e.stopPropagation();setOpen(true)}}>
            {preview && <img className="h-7 w-12 rounded-sm object-contain" src={preview} alt="" loading="lazy" draggable={false} />}
            <span className="truncate">{warned ? `审片提醒 · ${warnings[0] || "查看详情"}` : incomplete ? "查看审片 · 部分不可评分" : "查看审片 · 12 帧"}</span>
        </button>
        <AppModal title="视频审片" open={open} onCancel={()=>setOpen(false)} footer={null} width="min(960px, 92vw)">
            <div className="max-h-[75vh] overflow-y-auto">
                {review.shots.map((shot,i)=><section key={shot.id} className="mb-3">
                    <p>{review.shots.length > 1 ? `第 ${i+1} 段 · ` : ""}{shot.startSeconds.toFixed(2)}–{shot.endSeconds.toFixed(2)} 秒 · 硬切 {shot.sceneCuts.length} 次</p>
                    {isSheet(shot.contactSheetUrl)
                        ? <img className="h-auto w-full" src={shot.contactSheetUrl} alt="按时间顺序排列的 12 帧审片图" />
                        : <p>本段暂无审片图</p>}
                    {shot.boundaryCut && <p>分镜交界发生硬切</p>}
                    {shot.qualityChecks?.map(check=><p key={check.kind}>{check.detail}</p>)}
                    {shot.warnings.map((warning,j)=><p key={j} className="mt-1 rounded bg-amber-100 px-2 py-1 text-amber-950">{warning}</p>)}
                </section>)}
            </div>
        </AppModal>
    </>;
}
