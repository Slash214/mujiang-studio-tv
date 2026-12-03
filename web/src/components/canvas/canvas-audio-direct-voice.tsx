import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Button, Select } from "antd";
import { useState } from "react";

import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { ELEVENLABS_MISSING_VOICE_ISSUE } from "@/lib/audio-generation";
import {
    ELEVENLABS_LANGUAGE_OPTIONS,
    defaultElevenLabsSpeechModel,
    directVoicePatch,
    hasDirectVoice,
    isElevenLabsSpeechModel,
    projectElevenLabsVoiceOptions,
    type DirectVoiceOption,
} from "@/lib/elevenlabs-direct-voice";
import { listElevenLabsAccountVoices } from "@/services/api/elevenlabs-voices";
import { listProjectAssets } from "@/services/api/projects";
import type { AiConfig } from "@/stores/use-config-store";
import type { CanvasNodeMetadata } from "@/types/canvas";

import { useCanvasProjectLink } from "./canvas-project-link-context";

function optionKey(metadata: CanvasNodeMetadata | undefined) {
    if (metadata?.voiceProfileId) return `profile:${metadata.voiceProfileId}`;
    if (metadata?.voiceId) return `account:${metadata.voiceId}`;
    return undefined;
}

/**
 * 配音节点的音色行：没连角色卡时可从下拉直接选项目音色或 ElevenLabs 账号音色，并设语言。
 * 连了角色卡时以角色卡为准，只提示来源。缺音色时给出「添加角色卡」「直接选音色」两个动作。
 */
export function CanvasAudioDirectVoice({ metadata, config, characterCount, onChange }: {
    metadata: CanvasNodeMetadata | undefined;
    config: AiConfig;
    characterCount: number;
    onChange: (patch: Partial<CanvasNodeMetadata>) => void;
}) {
    const link = useCanvasProjectLink();
    const [open, setOpen] = useState(false);
    const [keyword, setKeyword] = useState("");
    const search = useDebouncedValue(keyword.trim(), 300);
    const elevenLabs = isElevenLabsSpeechModel(config.model);
    const listing = open && characterCount === 0;

    const projectAssets = useQuery({
        queryKey: ["project-assets", link.linkedProjectId, "voice-options"],
        queryFn: () => listProjectAssets(link.linkedProjectId!),
        enabled: listing && Boolean(link.linkedProjectId),
        retry: false,
    });
    const accountVoices = useInfiniteQuery({
        queryKey: ["elevenlabs", "account-voices", search],
        queryFn: ({ pageParam, signal }) => listElevenLabsAccountVoices({ search, pageToken: pageParam }, signal),
        initialPageParam: undefined as string | undefined,
        getNextPageParam: (page) => page.nextPageToken || undefined,
        enabled: listing,
        retry: false,
    });

    if (characterCount > 0) {
        return elevenLabs ? <p className="canvas-audio-voice-row m-0 px-2.5 py-1 text-xs text-[var(--user-ink-muted)]" role="note">音色来自连接的角色卡</p> : null;
    }

    const keywordLower = search.toLowerCase();
    const projectOptions = projectElevenLabsVoiceOptions(projectAssets.data?.assets ?? [])
        .filter((option) => !keywordLower || `${option.name}${option.detail ?? ""}`.toLowerCase().includes(keywordLower));
    const accountOptions: DirectVoiceOption[] = (accountVoices.data?.pages.flatMap((page) => page.voices) ?? []).map((voice) => ({
        key: `account:${voice.voiceId}`,
        source: "account",
        name: voice.name,
        detail: Object.values(voice.labels ?? {}).filter(Boolean).join(" · "),
        voiceId: voice.voiceId,
    }));
    const byKey = new Map([...projectOptions, ...accountOptions].map((option) => [option.key, option]));
    const selectedKey = elevenLabs ? optionKey(metadata) : undefined;
    const toOption = (option: DirectVoiceOption) => ({ value: option.key, label: option.detail ? `${option.name}（${option.detail}）` : option.name });
    const groups = [
        { label: link.linkedProjectId ? "项目音色" : "项目音色（画布未关联项目）", title: "项目音色", options: projectOptions.map(toOption) },
        { label: "账号音色", title: "账号音色", options: accountOptions.map(toOption) },
    ];
    // 重开节点时列表还没加载，用已保存的展示名占位，保证选中态与保存值一致。
    if (selectedKey && !byKey.has(selectedKey)) groups.unshift({ label: "当前音色", title: "当前音色", options: [{ value: selectedKey, label: metadata?.voiceName || "已选择的音色" }] });
    const loadError = projectAssets.error || accountVoices.error;
    const addCharacter = link.openProjectCharacters ?? link.openAttachProject;
    const missing = elevenLabs && !hasDirectVoice(metadata);

    return (
        <div className="canvas-audio-voice-row grid gap-1.5 px-2.5 py-1.5 text-xs" data-canvas-no-zoom onMouseDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Select size="small" aria-label="配音音色" className="min-w-0 flex-1" placeholder="直接选音色" showSearch filterOption={false}
                    open={open} onOpenChange={(next) => { setOpen(next); if (!next) setKeyword(""); }}
                    searchValue={keyword} onSearch={setKeyword} value={selectedKey}
                    loading={projectAssets.isFetching || accountVoices.isFetching}
                    notFoundContent={loadError ? <span role="alert">{loadError instanceof Error ? loadError.message : "音色读取失败"}</span> : accountVoices.isFetching ? "正在读取音色…" : "没有匹配的音色"}
                    options={groups.filter((group) => group.options.length)}
                    onPopupScroll={(event) => {
                        const target = event.currentTarget;
                        if (target.scrollTop + target.clientHeight >= target.scrollHeight - 24 && accountVoices.hasNextPage && !accountVoices.isFetchingNextPage) void accountVoices.fetchNextPage();
                    }}
                    onChange={(key: string) => {
                        const option = byKey.get(key);
                        if (!option) return;
                        // 不是 ElevenLabs 模型时切到模型目录默认的 eleven_v4。
                        const model = elevenLabs ? undefined : defaultElevenLabsSpeechModel(config);
                        onChange({ ...directVoicePatch(option), ...(model ? { model } : {}) });
                    }} />
                {elevenLabs ? (
                    <Select size="small" aria-label="配音语言" className="w-24 shrink-0" value={metadata?.voiceLanguage ?? ""}
                        options={ELEVENLABS_LANGUAGE_OPTIONS.map((item) => ({ ...item }))}
                        onChange={(value: string) => onChange({ voiceLanguage: value || undefined })} />
                ) : null}
            </div>
            {missing ? (
                <div className="flex flex-wrap items-center gap-2" role="alert">
                    <span className="text-[var(--status-warning)]">{ELEVENLABS_MISSING_VOICE_ISSUE}：连接已绑定音色的角色卡，或直接选择一个音色</span>
                    {addCharacter ? <Button size="small" onClick={addCharacter}>添加角色卡</Button> : null}
                    <Button size="small" onClick={() => setOpen(true)}>直接选音色</Button>
                </div>
            ) : null}
        </div>
    );
}
