import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { App, Button, Input, Radio, Tabs } from "antd";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { AppModal } from "@/components/ui/product/app-modal";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { defaultVoiceDescription, type VoiceCharacterSource } from "@/lib/elevenlabs-voice-defaults";
import {
    bindElevenLabsAccountVoice,
    designElevenLabsVoice,
    listElevenLabsAccountVoices,
    saveElevenLabsDesignedVoiceForCharacter,
    type ElevenLabsAccountVoice,
    type ElevenLabsDesignPreview,
    type ElevenLabsVoiceTarget,
} from "@/services/api/elevenlabs-voices";
import type { ProjectCharacterDetail } from "@/services/api/projects";
import { resourceFileUrl } from "@/services/api/resources";

type VoiceTab = "account" | "design";

/** 同一时间只播一段试听；再次点击同一段即停止。 */
function useSinglePlayer() {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const [playingId, setPlayingId] = useState<string | null>(null);
    const stop = () => {
        audioRef.current?.pause();
        audioRef.current = null;
        setPlayingId(null);
    };
    useEffect(() => () => { audioRef.current?.pause(); }, []);
    const toggle = (id: string, url: string) => {
        if (playingId === id) return stop();
        audioRef.current?.pause();
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.onended = () => setPlayingId(current => (current === id ? null : current));
        audio.onerror = () => setPlayingId(current => (current === id ? null : current));
        setPlayingId(id);
        void audio.play().catch(() => setPlayingId(current => (current === id ? null : current)));
    };
    return { playingId, toggle, stop };
}

function PlayButton({ playing, label, onClick }: { playing: boolean; label: string; onClick: () => void }) {
    return (
        <Button size="small" shape="circle" aria-label={playing ? `停止试听：${label}` : `试听：${label}`} aria-pressed={playing}
            icon={playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />} onClick={onClick} />
    );
}

const labelText = (voice: ElevenLabsAccountVoice) => Object.values(voice.labels ?? {}).filter(Boolean);

export function ElevenLabsVoiceModal({ open, target, character, defaultLine, onClose, onBound }: {
    open: boolean;
    target: ElevenLabsVoiceTarget;
    character: VoiceCharacterSource;
    /** 剧本里该角色的第一句，作为设计试听台词的默认值。 */
    defaultLine?: string;
    onClose: () => void;
    /** 绑定成功；成功提示由调用方统一给出。 */
    onBound: (detail: ProjectCharacterDetail, voiceName: string) => void;
}) {
    const { modal } = App.useApp();
    const player = useSinglePlayer();
    const [tab, setTab] = useState<VoiceTab>("account");
    const [keyword, setKeyword] = useState("");
    const search = useDebouncedValue(keyword.trim(), 300);
    const [accountVoiceId, setAccountVoiceId] = useState("");
    const [description, setDescription] = useState(() => defaultVoiceDescription(character));
    const [modelId, setModelId] = useState("eleven_ttv_v3");
    const [previewText, setPreviewText] = useState(defaultLine ?? "");
    const [previews, setPreviews] = useState<ElevenLabsDesignPreview[]>([]);
    const [previewId, setPreviewId] = useState("");
    const [voiceName, setVoiceName] = useState(`${character.name}的声音`);

    const voices = useInfiniteQuery({
        queryKey: ["elevenlabs", "account-voices", search],
        queryFn: ({ pageParam, signal }) => listElevenLabsAccountVoices({ search, pageToken: pageParam }, signal),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextPageToken || undefined,
        enabled: open && tab === "account",
        retry: false,
    });
    const accountVoices = voices.data?.pages.flatMap(page => page.voices) ?? [];
    const accountVoice = accountVoices.find(voice => voice.voiceId === accountVoiceId);

    const design = useMutation({
        mutationFn: () => designElevenLabsVoice({ description, previewText, modelId }),
        onSuccess: (result) => {
            setPreviews(result);
            setPreviewId(result[0]?.generatedVoiceId ?? "");
        },
    });
    const bind = useMutation({
        mutationFn: async (): Promise<{ detail: ProjectCharacterDetail; name: string }> => {
            if (tab === "account") {
                if (!accountVoice) throw new Error("请先选择一个音色");
                const definition = character.definition ?? {};
                const detail = await bindElevenLabsAccountVoice(accountVoice, target, {
                    language: typeof definition.voiceLanguage === "string" ? definition.voiceLanguage : undefined,
                    timbre: typeof definition.voiceTimbre === "string" ? definition.voiceTimbre : undefined,
                });
                return { detail, name: accountVoice.name };
            }
            const preview = previews.find(item => item.generatedVoiceId === previewId);
            if (!preview) throw new Error("请先选择一版试听");
            const name = voiceName.trim();
            const detail = await saveElevenLabsDesignedVoiceForCharacter({
                ...target, language: typeof character.definition?.voiceLanguage === "string" ? character.definition.voiceLanguage : undefined, generatedVoiceId: preview.generatedVoiceId, name, description: description.trim(), sampleResourceId: preview.resourceId,
            });
            return { detail, name };
        },
        onSuccess: ({ detail, name }) => {
            player.stop();
            onBound(detail, name);
        },
    });

    const confirmDesign = () => modal.confirm({
        title: "生成 ElevenLabs 试听？",
        content: "会调用 ElevenLabs 声音设计，消耗账号额度。失败不会自动重试。",
        okText: "确认生成",
        cancelText: "取消",
        onOk: () => { setPreviews([]); setPreviewId(""); design.mutate(); },
    });

    const busy = bind.isPending || design.isPending;
    const accountPanel = (
        <div className="grid gap-3">
            <Input.Search allowClear placeholder="搜索音色名、口音或描述" value={keyword} onChange={event => setKeyword(event.target.value)} aria-label="搜索 ElevenLabs 音色" />
            {voices.isError ? (
                <p role="alert" className="m-0 text-[13px] leading-5 text-destructive">读取账号音色失败：{voices.error instanceof Error ? voices.error.message : String(voices.error)}</p>
            ) : voices.isPending ? (
                <p className="m-0 text-[13px] leading-5 text-muted-foreground">正在读取账号音色…</p>
            ) : accountVoices.length ? (
                <Radio.Group className="grid gap-2" value={accountVoiceId} onChange={event => setAccountVoiceId(event.target.value)} aria-label="账号音色">
                    {accountVoices.map(voice => (
                        <div key={voice.voiceId} className="flex min-w-0 items-center gap-3 rounded-md border border-border px-3 py-2">
                            <Radio value={voice.voiceId} aria-label={voice.name} />
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-[14px] font-medium leading-[22px]" title={voice.name}>{voice.name}</div>
                                <div className="flex flex-wrap gap-1 text-xs leading-[18px] text-muted-foreground" title={voice.description}>
                                    {[voice.category, ...labelText(voice)].filter(Boolean).map(tag => <span key={tag} className="rounded bg-muted px-1">{tag}</span>)}
                                </div>
                            </div>
                            {voice.previewUrl ? <PlayButton playing={player.playingId === voice.voiceId} label={voice.name} onClick={() => player.toggle(voice.voiceId, voice.previewUrl!)} /> : null}
                        </div>
                    ))}
                </Radio.Group>
            ) : (
                <p className="m-0 text-[13px] leading-5 text-muted-foreground">{search ? "没有匹配的音色。" : "这个 ElevenLabs 账号里还没有音色，可以切到「按描述设计」。"}</p>
            )}
            {voices.hasNextPage ? <Button onClick={() => void voices.fetchNextPage()} loading={voices.isFetchingNextPage}>加载更多</Button> : null}
        </div>
    );

    const designPanel = (
        <div className="grid gap-3">
            <label className="grid gap-1 text-xs font-medium">
                设计模型
                <select value={modelId} onChange={event => setModelId(event.target.value)}><option value="eleven_ttv_v3">Voice Design v3</option><option value="eleven_multilingual_ttv_v2">Multilingual v2</option></select>
            </label>
            <label className="grid gap-1 text-xs font-medium">
                声音描述
                <Input.TextArea autoSize={{ minRows: 3, maxRows: 6 }} value={description} onChange={event => setDescription(event.target.value)}
                    placeholder="例如：二十岁左右的少年，嗓音干净略带沙哑，说话急促有劲，普通话。" />
            </label>
            <label className="grid gap-1 text-xs font-medium">
                试听台词
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} value={previewText} onChange={event => setPreviewText(event.target.value)} placeholder="不足 100 字时，按人物描述补充中性试听文本" />
            </label>
            <div className="flex items-center gap-3">
                <Button onClick={confirmDesign} loading={design.isPending} disabled={!description.trim() || bind.isPending}>{previews.length ? "重新生成试听" : "生成试听"}</Button>
                <span className="text-xs text-muted-foreground">会消耗 ElevenLabs 额度，生成前会再确认一次。</span>
            </div>
            {design.isError ? <p role="alert" className="m-0 text-[13px] leading-5 text-destructive">生成试听失败：{design.error instanceof Error ? design.error.message : String(design.error)}</p> : null}
            {previews.length ? (
                <>
                    <Radio.Group className="grid gap-2" value={previewId} onChange={event => setPreviewId(event.target.value)} aria-label="设计试听">
                        {previews.map((preview, index) => (
                            <div key={preview.generatedVoiceId} className="flex items-center gap-3 rounded-md border border-border px-3 py-2">
                                <Radio value={preview.generatedVoiceId} aria-label={`第 ${index + 1} 版`} />
                                <span className="flex-1 text-[14px] leading-[22px]">第 {index + 1} 版{preview.durationMs ? <span className="ml-2 text-xs text-muted-foreground [font-variant-numeric:tabular-nums]">{(preview.durationMs / 1000).toFixed(1)} 秒</span> : null}</span>
                                <PlayButton playing={player.playingId === preview.generatedVoiceId} label={`第 ${index + 1} 版`} onClick={() => player.toggle(preview.generatedVoiceId, resourceFileUrl(preview.resourceId))} />
                            </div>
                        ))}
                    </Radio.Group>
                    <label className="grid gap-1 text-xs font-medium">
                        音色名
                        <Input value={voiceName} onChange={event => setVoiceName(event.target.value)} maxLength={60} status={voiceName.trim() ? undefined : "error"} />
                    </label>
                </>
            ) : null}
        </div>
    );

    const canBind = tab === "account" ? Boolean(accountVoice) : Boolean(previewId && voiceName.trim());
    return (
        <AppModal open={open} scrollBody width={640} title={`ElevenLabs 音色 · ${character.name}`}
            onCancel={() => { player.stop(); onClose(); }}
            okText={tab === "account" ? "绑定给这个角色" : "保存并绑定"} cancelText="取消"
            okButtonProps={{ disabled: !canBind || design.isPending, loading: bind.isPending }}
            onOk={() => { if (!busy) bind.mutate(); }}>
            <div data-canvas-keyboard-scope>
                <Tabs activeKey={tab} onChange={key => { player.stop(); setTab(key as VoiceTab); }} items={[
                    { key: "account", label: "从账号选", children: accountPanel },
                    { key: "design", label: "按描述设计", children: designPanel },
                ]} />
                {bind.isError ? <p role="alert" className="m-0 text-[13px] leading-5 text-destructive">绑定失败：{bind.error instanceof Error ? bind.error.message : String(bind.error)}</p> : null}
            </div>
        </AppModal>
    );
}
