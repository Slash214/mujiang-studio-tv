import { CanvasNodeType, type CanvasNodeData, type StoryboardRow } from "@/types/canvas";
import type { CharacterTraits } from "./traits";

type Reference = { originalNodeId: string; nodeId: string; firstPanel?: true };
type Subject = CharacterTraits & { name: string; nodeId?: string; description?: string };

const sheetSuffix = /[_·\s-]*四视图(?:角色卡)?$/u;
export function isT8CharacterSheet(node: CanvasNodeData) {
    return Boolean(node.metadata?.characterSheetSourceId || sheetSuffix.test(node.title || ""));
}

function nameOf(node: CanvasNodeData) {
    return (node.title || "").replace(/^角色[_·\s-]*/u, "").replace(sheetSuffix, "").replace(/[_·\s-]+(?:全身图|全身像|半身图|半身像|定妆图|定妆照|角色原图)$/u, "").trim();
}
const ready = (node?: CanvasNodeData) => node?.type === CanvasNodeType.Image && !!(node.metadata?.storageKey || node.metadata?.content);

export function resolveT8References(row: StoryboardRow, nodes: readonly CanvasNodeData[], orderedIds: readonly string[]) {
    const byId = new Map(nodes.map(node => [node.id,node]));
    const cast = row.characters ?? [];
    const role = new Map((row.assetBindings ?? []).map(b => [b.nodeId,b.role]));
    const characters: Subject[] = [...new Map(cast.map(c => [c.characterName.trim(), c])).values()]
        .map(c => ({name:c.characterName.trim(),description:c.characterDescription}));
    const images: Reference[] = [];
    const assigned = new Set<string>();
    for (const id of [...orderedIds, ...cast.flatMap(c => c.characterImageNodeId ? [c.characterImageNodeId] : [])]) {
        const node = byId.get(id);
        if (!node || node.type !== CanvasNodeType.Image) continue;
        const isSheet = isT8CharacterSheet(node);
        const linked = isSheet ? byId.get(node.metadata?.characterSheetSourceId || "") : undefined;
        const named = isSheet && !ready(linked) ? orderedIds.map(other => byId.get(other)).find(other => ready(other)
            && !!other && !other.metadata?.characterSheetSourceId && !sheetSuffix.test(other.title)
            && nameOf(other) === nameOf(node) && (role.get(other.id) === "character" || /^角色_/.test(other.title))) : undefined;
        const source = ready(linked) ? linked : named;
        const actual = ready(source) ? source! : node;
        if (!ready(actual)) continue;
        const character = cast.find(c => c.characterImageNodeId === id || c.characterImageNodeId === actual.id)
            ?? cast.find(c => c.characterName.trim() === nameOf(node));
        if (character || isSheet || role.get(id) === "character" || node.metadata?.assetCategory === "character" || /^角色_/u.test(node.title)) {
            const name = character?.characterName.trim() || nameOf(source ?? node) || node.title;
            let subject = characters.find(c => c.name === name);
            if (!subject) { subject = { name }; characters.push(subject); }
            if (assigned.has(name)) continue;
            assigned.add(name);
            Object.assign(subject, node.metadata?.characterTraits, source?.metadata?.characterTraits, {nodeId:actual.id});
        }
        if (!images.some(image => image.nodeId === actual.id)) {
            images.push({originalNodeId:id,nodeId:actual.id,...(isSheet && actual === node && {firstPanel:true as const})});
        }
    }
    return { images, characters };
}
