import type { CanvasNodeData } from "@/types/canvas";

export type CharacterTraits = { clothing?: string; distinguishingMark?: string; shoes?: string };
export const traitFields = { clothing: "服装", distinguishingMark: "标志物", shoes: "鞋" } as const;
const keys = Object.keys(traitFields) as (keyof CharacterTraits)[];

function quote(text: string) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Match the saved template surrounding each editable field independently. Edits elsewhere in
// the prompt do not erase the values already recorded on a character.
export function traitsFromPrompt(template: string, prompt: string): CharacterTraits {
    const pieces = template.split(/(\{[^{}\n]+\})/u);
    const traits: CharacterTraits = {};
    for (const key of keys) {
        const pos = pieces.indexOf(`{${traitFields[key]}}`);
        if (pos < 0) continue;
        const left = (pieces[pos-1] || "").split("\n").at(-1)?.slice(-30) || "";
        const right = (pieces[pos+1] || "").split("\n")[0].slice(0,24);
        if (!left && !right) continue;
        const match = new RegExp((left ? quote(left) : "^") + "([^\\n]+?)" + (right ? quote(right) : "$"), "mu").exec(prompt);
        const value = match?.[1]?.trim();
        if (value && !/[{}｛｝]/u.test(value)) traits[key] = value;
    }
    return traits;
}

export function recordCharacterTraits(nodes: CanvasNodeData[], sheetId: string, prompt: string) {
    const sheet = nodes.find(node => node.id === sheetId);
    const meta = sheet?.metadata;
    if (!meta?.characterSheetSourceId || !meta.characterSheetTemplate) return nodes;
    const traits = traitsFromPrompt(meta.characterSheetTemplate, prompt);
    if (!Object.keys(traits).length) return nodes;
    return nodes.map(node => node.id === sheetId || node.id === meta.characterSheetSourceId
        ? { ...node, metadata: { ...node.metadata, characterTraits: { ...node.metadata?.characterTraits, ...traits } } }
        : node);
}

