import { useEffect, useState, type CSSProperties } from "react";
import { LoaderCircle } from "lucide-react";

/** 自动拆分要等文本模型写完整张表，期间表格不变；盖一层进度，告诉用户在做什么、已经等了多久。 */
export function StoryboardSplitProgress({ stage, startedAt, color, muted, background, style }: {
    stage: string;
    startedAt?: string;
    color: string;
    muted: string;
    background: string;
    style?: CSSProperties;
}) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);
    const started = startedAt ? Date.parse(startedAt) : Number.NaN;
    const elapsed = Number.isFinite(started) ? Math.max(0, Math.floor((now - started) / 1000)) : undefined;
    return (
        <div role="status" aria-live="polite" className="pointer-events-none absolute inset-x-0 z-10 grid place-items-center px-6" style={{ background, ...style }}>
            <div className="grid justify-items-center gap-1.5 text-center">
                <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" style={{ color }} />
                <div className="text-[13px] font-medium leading-5">正在拆分镜头 · {stage}</div>
                <div className="text-xs leading-[18px] tabular-nums" style={{ color: muted }}>
                    {elapsed === undefined ? "" : `已用 ${elapsed} 秒 · `}通常需要 1–3 分钟，完成后表格会自动更新
                </div>
            </div>
        </div>
    );
}
