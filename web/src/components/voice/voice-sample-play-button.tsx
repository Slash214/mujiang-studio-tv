import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { resourceFileUrl } from "@/services/api/resources";

/** 角色卡上重新试听已绑定的声音样本；卸载时停止播放。 */
export function VoiceSamplePlayButton({ resourceId, label, className = "" }: { resourceId: string; label: string; className?: string }) {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const [playing, setPlaying] = useState(false);
    useEffect(() => () => { audioRef.current?.pause(); }, []);
    const toggle = () => {
        if (playing) {
            audioRef.current?.pause();
            setPlaying(false);
            return;
        }
        const audio = audioRef.current ?? new Audio(resourceFileUrl(resourceId));
        audioRef.current = audio;
        audio.currentTime = 0;
        audio.onended = () => setPlaying(false);
        audio.onerror = () => setPlaying(false);
        setPlaying(true);
        void audio.play().catch(() => setPlaying(false));
    };
    return (
        <button type="button" className={`inline-flex size-6 shrink-0 items-center justify-center rounded-full hover:bg-muted ${className}`}
            aria-label={playing ? `停止试听：${label}` : `试听：${label}`} aria-pressed={playing} title={playing ? "停止试听" : "试听声音"}
            onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); toggle(); }}>
            {playing ? <Pause className="size-3.5" aria-hidden="true" /> : <Play className="size-3.5" aria-hidden="true" />}
        </button>
    );
}
