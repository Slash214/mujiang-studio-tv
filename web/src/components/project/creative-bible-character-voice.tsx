import { Button } from "antd";
import { AudioLines } from "lucide-react";
import { useState } from "react";

import { ElevenLabsVoiceModal } from "@/components/voice/elevenlabs-voice-modal";
import type { CreativeBibleCharacter } from "@/services/api/creative-bible";
import type { ProjectAsset, ProjectCharacterDetail } from "@/services/api/projects";

/**
 * 设定集角色档案的「角色卡 + 音色」行。回显只读项目角色数据（characterAssetId 对应的项目资产），
 * 档案 id、referenceAssetId 都不是角色卡 ID。还没有角色卡的档案（含纯文字档案）先保存设定集，
 * 由后端建立并返回稳定的 characterAssetId，再打开已有的 ElevenLabs 音色选择器绑定。
 */
export function CreativeBibleCharacterVoice({ projectId, character, projectCharacters, loading, ensureCharacterAssetId, onBound }: {
    projectId?: string;
    character: CreativeBibleCharacter;
    projectCharacters: readonly ProjectAsset[];
    loading: boolean;
    /** 保存设定集并返回该档案的角色卡 ID；失败时抛错，由调用方提示。 */
    ensureCharacterAssetId: (archiveId: string) => Promise<string | undefined>;
    onBound: (detail: ProjectCharacterDetail, voiceName: string) => void;
}) {
    const [preparing, setPreparing] = useState(false);
    const [target, setTarget] = useState<string | null>(null);
    if (!projectId) {
        return <p className="m-0 text-xs text-[var(--user-ink-muted)]">画布还没关联项目，关联后可建角色卡并绑定音色。</p>;
    }
    const asset = character.characterAssetId ? projectCharacters.find((item) => item.id === character.characterAssetId) : undefined;
    const voiceName = asset?.character?.voice?.profile.name;
    const name = character.name.trim();
    const status = !character.characterAssetId
        ? "还没有角色卡，绑定音色时会自动建立"
        : loading
          ? "正在读取角色卡…"
          : !asset
            ? "角色卡已不存在，保存后会重新关联"
            : `角色卡：${asset.title} · 音色：${voiceName || "未绑定"}`;

    const openPicker = async () => {
        if (!name || preparing) return;
        setPreparing(true);
        try {
            const assetId = await ensureCharacterAssetId(character.id);
            if (assetId) setTarget(assetId);
        } finally {
            setPreparing(false);
        }
    };

    return (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2">
            <span className="min-w-0 text-xs text-[var(--user-ink-muted)]" data-testid="bible-character-card-status">{status}</span>
            <Button size="small" icon={<AudioLines size={14} />} loading={preparing} disabled={!name} onClick={() => void openPicker()}>
                {voiceName ? "更换音色" : "绑定音色"}
            </Button>
            {target ? (
                <ElevenLabsVoiceModal open target={{ projectId, characterAssetId: target }}
                    character={{ name, assetId: target, definition: { appearance: character.appearance, wardrobe: character.wardrobe, voice: character.voice, ...(asset?.character?.definition ?? {}) } }}
                    onClose={() => setTarget(null)}
                    onBound={(detail, boundName) => { setTarget(null); onBound(detail, boundName); }} />
            ) : null}
        </div>
    );
}
