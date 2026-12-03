import { useMemo, useState } from "react";
import { Image as ImageIcon, LoaderCircle, Music2, Play, UserRound } from "lucide-react";

import { CachedResourceImage } from "@/components/cached-resource-image";
import { canvasNodeForProjectAsset } from "@/lib/canvas/canvas-project-reference-assets";
import { ASSET_CATEGORY_LABELS } from "@/lib/asset-category";
import type { ProjectAsset } from "@/services/api/projects";
import type { CanvasNodeData } from "@/types/canvas";

const BINDABLE_MEDIA = new Set(["image", "video", "audio"]);

/** 分镜行能绑定的项目资产：角色卡和图片/视频/音频（文本不能作镜头参考）。已经放上画布的在「画布可用资产」里列出，这里不重复。 */
export function storyboardProjectAssetCandidates(projectAssets: ProjectAsset[], nodes: CanvasNodeData[]) {
    return projectAssets.filter((asset) => (asset.character || BINDABLE_MEDIA.has(asset.mediaType)) && !canvasNodeForProjectAsset(nodes, asset));
}

export function StoryboardProjectAssetList({ assets, onPick }: { assets: ProjectAsset[]; onPick: (asset: ProjectAsset) => Promise<void> }) {
    const [busyId, setBusyId] = useState("");
    const [error, setError] = useState("");
    const sorted = useMemo(() => [...assets].sort((left, right) => Number(Boolean(right.character)) - Number(Boolean(left.character))), [assets]);
    if (!sorted.length) return null;
    return (
        <div className="space-y-1.5 border-t border-foreground/10 pt-2">
            <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--fs-caption)] font-medium text-[var(--user-ink-muted)]">项目资产</span>
                <span className="text-[var(--fs-caption)] tabular-nums text-[var(--user-ink-muted)]">{sorted.length} 个</span>
            </div>
            <p className="text-[var(--fs-caption)] leading-[18px] text-[var(--user-ink-muted)]">点选后放上画布并关联到这一镜</p>
            <div className="thin-scrollbar max-h-52 space-y-1 overflow-y-auto pr-0.5">
                {sorted.map((asset) => {
                    const busy = busyId === asset.id;
                    const label = asset.character ? "角色" : ASSET_CATEGORY_LABELS[asset.category] || "素材";
                    return (
                        <button
                            key={asset.id}
                            type="button"
                            disabled={Boolean(busyId)}
                            aria-busy={busy || undefined}
                            className="flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left outline-none transition hover:border-foreground/15 hover:bg-foreground/[0.035] focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] disabled:cursor-wait"
                            onClick={() => {
                                setBusyId(asset.id);
                                setError("");
                                void onPick(asset)
                                    .catch((reason) => setError(reason instanceof Error ? reason.message : "项目资产没能放上画布"))
                                    .finally(() => setBusyId(""));
                            }}
                        >
                            <span className="grid size-4 shrink-0 place-items-center">{busy ? <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" /> : null}</span>
                            <span className="relative grid size-7 shrink-0 place-items-center overflow-hidden rounded border border-foreground/10 bg-foreground/[0.04] text-foreground/50">
                                <ProjectAssetThumbnail asset={asset} />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[var(--fs-caption)] font-medium" title={asset.title}>{asset.title || "未命名资产"}</span>
                            <span className="shrink-0 rounded border border-foreground/15 px-1.5 py-0.5 text-[var(--fs-caption)] text-[var(--user-ink-muted)]">{label}</span>
                        </button>
                    );
                })}
            </div>
            {error ? <p role="alert" className="text-[var(--fs-caption)] leading-[18px] text-destructive">{error}</p> : null}
        </div>
    );
}

function ProjectAssetThumbnail({ asset }: { asset: ProjectAsset }) {
    const cover = asset.character?.representations.find((item) => item.role === "turnaround_sheet")
        || asset.character?.representations.find((item) => item.role === "primary")
        || asset.character?.representations.find((item) => item.role === "front");
    const storageKey = cover ? `resource:${cover.resourceId}` : asset.mediaType === "image" ? asset.storageKey : undefined;
    const fallback = asset.character ? <UserRound className="size-4" /> : asset.mediaType === "video" ? <Play className="size-4" /> : asset.mediaType === "audio" ? <Music2 className="size-4" /> : <ImageIcon className="size-4" />;
    if (!storageKey) return fallback;
    return <CachedResourceImage storageKey={storageKey} previewSize={128} alt="" loading="lazy" decoding="async" draggable={false} className="size-full object-cover" fallback={fallback} />;
}
