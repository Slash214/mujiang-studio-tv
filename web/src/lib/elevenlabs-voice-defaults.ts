/** ElevenLabs 声音设计的默认描述与试听台词：只做纯文本整理，用户在弹窗里可改。 */

export type VoiceCharacterSource = {
    name: string;
    aliases?: string[];
    assetId?: string;
    definition?: Record<string, unknown>;
};

/** 剧本里的一句（或一段）台词，以及这一镜里出场的角色。 */
export type DialogueSource = {
    dialogue: string;
    characters?: Array<{ characterName?: string; characterAssetId?: string }>;
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** 用角色定义里的语言口音、年龄感、音色气质拼一段描述。 */
export function defaultVoiceDescription(character: VoiceCharacterSource) {
    const definition = character.definition ?? {};
    const parts = [
        text(definition.voiceAge) && `年龄感：${text(definition.voiceAge)}`,
        text(definition.voiceTimbre) && `音色：${text(definition.voiceTimbre)}`,
        text(definition.voiceLanguage) && `语言与口音：${text(definition.voiceLanguage)}`,
    ].filter(Boolean);
    const personality = text(definition.personality);
    if (personality) parts.push(`性格：${personality}`);
    return parts.length ? `${character.name}的声音。${parts.join("；")}。` : "";
}

const speakerLine = /^\s*([^：:\n]{1,20})\s*[：:]\s*(.+?)\s*$/u;
const stripQuotes = (line: string) => line.replace(/^[「『“"‘']+|[」』”"’']+$/gu, "").trim();

/**
 * 取剧本里这个角色的第一句台词：
 * 1. 「角色名：台词」格式里，名字或别名匹配的第一句；
 * 2. 否则，这一镜只登记了这一个角色、台词没有标说话人时，取第一行。
 */
export function firstCharacterLine(sources: DialogueSource[], character: VoiceCharacterSource) {
    const names = new Set([character.name, ...(character.aliases ?? [])].map(name => name.trim()).filter(Boolean));
    for (const source of sources) {
        const lines = source.dialogue.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        for (const line of lines) {
            const match = speakerLine.exec(line);
            if (match && names.has(match[1].trim())) return stripQuotes(match[2]);
        }
        const speakers = source.characters ?? [];
        const onlyThisCharacter = speakers.length === 1 && (
            (character.assetId && speakers[0].characterAssetId === character.assetId) || names.has(speakers[0].characterName?.trim() ?? "")
        );
        if (onlyThisCharacter && lines.length && !lines.some(line => speakerLine.test(line))) return stripQuotes(lines[0]);
    }
    return "";
}
