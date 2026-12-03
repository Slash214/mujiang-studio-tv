import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";

/** 能放上画布引用的项目资产：带角色卡的角色，以及图片、视频、音频、文本素材；模型和未建卡的实体不算。 */
export function isProjectReferenceAsset(asset: ProjectAsset) {
    if (asset.category === "character" && asset.character) return true;
    return asset.mediaType !== "model" && asset.mediaType !== "entity";
}

export function projectReferenceAssets(detail?: ProjectDetail) {
    return (detail?.assets || []).filter(isProjectReferenceAsset);
}

/** 画布上已经引入过这个项目资产的节点（角色卡按角色 ID，素材按资产 ID）。 */
export function canvasNodeForProjectAsset(nodes: CanvasNodeData[], asset: Pick<ProjectAsset, "id">) {
    return nodes.find((node) => node.metadata?.characterAssetId === asset.id || node.metadata?.assetId === asset.id);
}

/** 项目资产的封面：角色卡取三视图/主图/正面，图片素材取自身资源。 */
export function projectAssetCoverStorageKey(asset: ProjectAsset) {
    const representations = asset.character?.representations || [];
    const cover = representations.find((item) => item.role === "turnaround_sheet") || representations.find((item) => item.role === "primary") || representations.find((item) => item.role === "front");
    if (cover) return `resource:${cover.resourceId}`;
    return asset.mediaType === "image" ? asset.storageKey : undefined;
}

export type ProjectCharacterIdentity = { asset: ProjectAsset; versionId: string; name: string; aliases: string[] };

export function projectCharacterIdentities(detail?: ProjectDetail): ProjectCharacterIdentity[] {
    return (detail?.assets || []).flatMap((asset) => {
        const card = asset.category === "character" ? asset.character : undefined;
        if (!card?.versionId) return [];
        const aliases = Array.isArray(card.definition.aliases) ? card.definition.aliases.filter((alias): alias is string => typeof alias === "string") : [];
        const name = normalizeCharacterName(asset.title);
        return [{ asset, versionId: card.versionId, name, aliases: aliases.map(normalizeCharacterName).filter(Boolean) }];
    });
}

function normalizeCharacterName(value: string) {
    return value.replace(/\s+/g, "").toLocaleLowerCase("zh-CN");
}

/**
 * 分镜行里只有角色名（模型拆分结果）时，按名称或别名对上同名项目角色，补上角色 ID 和版本。
 * 已经带角色 ID 的引用保持不动；没有任何改动时原样返回同一个数组。
 */
export function matchStoryboardRowCharacters(rows: StoryboardRow[], characters: ProjectCharacterIdentity[], available?: ReadonlySet<string>) {
    const matched = new Map<string, ProjectCharacterIdentity>();
    if (!characters.length) return { rows, matched: [] as ProjectCharacterIdentity[] };
    let changed = false;
    const next = rows.map((row) => {
        let rowChanged = false;
        const refs = (row.characters || []).map((ref) => {
            if (ref.characterAssetId?.trim()) return ref;
            const name = normalizeCharacterName(ref.characterName || "");
            if (!name) return ref;
            const exact = characters.filter((candidate) => candidate.name === name);
            const candidates = exact.length ? exact : characters.filter((candidate) => candidate.aliases.includes(name));
            if (candidates.length !== 1) return ref;
            const identity = candidates[0];
            if (available && !available.has(identity.asset.id)) return ref;
            matched.set(identity.asset.id, identity);
            rowChanged = true;
            return { ...ref, characterAssetId: identity.asset.id, characterVersionId: identity.versionId };
        });
        if (!rowChanged) return row;
        changed = true;
        return { ...row, characters: refs };
    });
    return { rows: changed ? next : rows, matched: [...matched.values()] };
}
