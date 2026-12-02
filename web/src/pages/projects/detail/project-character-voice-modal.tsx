import { useMutation } from "@tanstack/react-query";
import { App, Button, Input, Modal, Popconfirm } from "antd";
import { AudioLines, FolderOpen, VolumeX } from "lucide-react";
import { useState } from "react";

import { ElevenLabsVoiceModal } from "@/components/voice/elevenlabs-voice-modal";
import { CHARACTER_VOICE_FORMAT_LABEL } from "@/lib/character-voice-formats";
import { firstCharacterLine, type DialogueSource } from "@/lib/elevenlabs-voice-defaults";
import { bindProjectCharacterVoice, unbindProjectCharacterVoice, type ProjectAsset, type ProjectCharacterDetail, type ProjectDetail } from "@/services/api/projects";

/** 项目镜头按顺序给出台词，附上这一镜引用的角色，用于取角色第一句。 */
export function projectDialogueSources(detail: Pick<ProjectDetail, "shots" | "shotRevisions" | "shotReferences">): DialogueSource[] {
    const revisions = new Map(detail.shotRevisions.map(revision => [revision.id, revision]));
    return [...detail.shots].sort((a, b) => a.position - b.position).flatMap(shot => {
        const revision = shot.currentRevisionId ? revisions.get(shot.currentRevisionId) : undefined;
        if (!revision?.dialogue?.trim()) return [];
        const characters = detail.shotReferences
            .filter(reference => reference.shotId === shot.id && reference.asset?.category === "character")
            .map(reference => ({ characterAssetId: reference.asset!.id, characterName: reference.asset!.title }));
        return [{ dialogue: revision.dialogue, characters }];
    });
}

const aliasList = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);

/** 角色「声音」入口：上传/选择声音素材，或打开 ElevenLabs 音色库。调用方按角色 id 设 key，切换角色时重置表单。 */
export function ProjectCharacterVoiceModal({ projectId, asset, dialogueSources, sample, onPickSample, onClose, onBound }: {
    projectId: string;
    asset: ProjectAsset | null;
    dialogueSources: DialogueSource[];
    sample: { resourceId: string; name: string; url: string } | null;
    onPickSample: () => void;
    onClose: () => void;
    /** 绑定或解绑成功后返回新角色版本与提示文案。 */
    onBound: (detail: ProjectCharacterDetail, message: string) => void;
}) {
    const { message } = App.useApp();
    const [elevenLabsOpen, setElevenLabsOpen] = useState(false);
    const [instructions, setInstructions] = useState(asset?.character?.voice?.instructions || "");
    const failed = (fallback: string) => (error: unknown) => message.error(error instanceof Error ? error.message : fallback);
    const bind = useMutation({
        mutationFn: () => {
            if (!asset || !sample) return Promise.reject(new Error("请选择一份声音素材"));
            return bindProjectCharacterVoice(projectId, asset.id, { sampleResourceId: sample.resourceId, voiceName: sample.name, instructions });
        },
        onSuccess: (result) => onBound(result, "声音素材已绑定到新角色版本"),
        onError: failed("声音绑定失败"),
    });
    const unbind = useMutation({
        mutationFn: () => (asset ? unbindProjectCharacterVoice(projectId, asset.id) : Promise.reject(new Error("未选择角色"))),
        onSuccess: (result) => onBound(result, "声音绑定已解除并生成新角色版本"),
        onError: failed("声音解绑失败"),
    });
    const definition = asset?.character?.definition ?? {};
    const voiceCharacter = asset ? { name: asset.title, assetId: asset.id, aliases: aliasList(definition.aliases), definition } : null;
    return (
        <>
            <Modal className="workspace-modal workspace-modal-compact" title={`绑定声音素材 · ${asset?.title || ""}`} open={Boolean(asset)} okText="绑定并生成新版本" cancelText="取消" okButtonProps={{ loading: bind.isPending, disabled: !sample }} onCancel={onClose} onOk={() => bind.mutate()}>
                <div className="grid gap-3">
                    <div className="rounded-md border border-border/70 bg-foreground/[.025] p-3">
                        <div className="flex items-center justify-between gap-3"><div className="min-w-0"><div className="text-[var(--fs-label)] text-foreground/48">当前声音素材</div><div className="mt-1 truncate text-sm font-medium">{sample?.name || "尚未选择声音素材"}</div></div><Button icon={<FolderOpen className="size-3.5" />} onClick={onPickSample}>选择或上传音频</Button></div>
                        {sample ? <audio className="mt-3 w-full" src={sample.url} controls preload="metadata" aria-label={`试听：${sample.name}`} /> : <div className="mt-2 text-[var(--fs-tiny)] text-foreground/42">从素材库选择已有音频，或上传 {CHARACTER_VOICE_FORMAT_LABEL} 格式的声音样本。</div>}
                    </div>
                    <div className="flex items-center justify-between gap-3 rounded-md border border-border/70 p-3">
                        <div className="min-w-0 text-[var(--fs-label)] text-foreground/55">从 ElevenLabs 账号选音色，或按角色描述设计一个新音色。</div>
                        <Button icon={<AudioLines className="size-3.5" />} onClick={() => setElevenLabsOpen(true)}>ElevenLabs 音色</Button>
                    </div>
                    <Input.TextArea rows={3} value={instructions} placeholder="表演指令，例如：克制、温暖、语速稍慢" onChange={(event) => setInstructions(event.target.value)} />
                    {asset?.character && asset.character.voiceStatus !== "missing" ? <div className="flex items-center justify-between pt-1"><span className="text-[var(--fs-label)] text-foreground/45">当前绑定：{asset.character.voice?.profile.name || "声音素材不可用"}</span><Popconfirm title="解除当前声音绑定？" description="该操作会保留历史版本，并创建一个未绑定声音的新版本。" okText="解除" cancelText="取消" onConfirm={() => unbind.mutate()}><Button type="text" danger size="small" loading={unbind.isPending} icon={<VolumeX className="size-3.5" />}>解除声音</Button></Popconfirm></div> : null}
                </div>
            </Modal>
            {asset && voiceCharacter && elevenLabsOpen ? (
                <ElevenLabsVoiceModal
                    open
                    target={{ projectId, characterAssetId: asset.id }}
                    character={voiceCharacter}
                    defaultLine={firstCharacterLine(dialogueSources, voiceCharacter)}
                    onClose={() => setElevenLabsOpen(false)}
                    onBound={(detail, voiceName) => { setElevenLabsOpen(false); onBound(detail, `已绑定 ElevenLabs 音色「${voiceName}」`); }}
                />
            ) : null}
        </>
    );
}
