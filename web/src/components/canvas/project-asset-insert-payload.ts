import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { compileCharacterReferencePrompt } from "@/lib/canvas/canvas-character-reference";
import { resourceFileUrl, resourceIdFromStorageKey } from "@/services/api/resources";
import type { ProjectAsset } from "@/services/api/projects";
import { getWorkspaceAsset } from "@/services/api/workspace-data";
import type { Asset } from "@/stores/use-asset-store";

/** 项目资产转成插入画布的载荷。角色卡和已有本地素材直接转换，其余先从工作区读回素材内容。 */
export async function resolveProjectAssetInsertPayload(project: ProjectAsset, media?: Asset): Promise<InsertAssetPayload> {
    if ((project.category === "character" && project.character) || media) return projectAssetInsertPayload({ project, media });
    const { asset } = await getWorkspaceAsset(project.id);
    return projectAssetInsertPayload({ project, media: asset });
}

export function projectAssetInsertPayload({ project, media }: { project?: ProjectAsset; media?: Asset }): InsertAssetPayload {
    if (project?.category === "character" && project.character) return projectCharacterToInsertPayload(project);
    if (!media && project) {
        const resourceId = resourceIdFromStorageKey(project.storageKey);
        const remoteUrl = resourceId ? resourceFileUrl(resourceId) : "";
        if (project.mediaType === "text" && project.previewText) return { kind: "text", content: project.previewText, title: project.title, assetId: project.id };
        if (project.mediaType === "video" && remoteUrl) return { kind: "video", url: remoteUrl, storageKey: project.storageKey, title: project.title, assetId: project.id };
        if (project.mediaType === "audio" && remoteUrl) return { kind: "audio", url: remoteUrl, storageKey: project.storageKey, title: project.title, assetId: project.id };
        if (project.mediaType === "image" && remoteUrl) return { kind: "image", dataUrl: remoteUrl, storageKey: project.storageKey, title: project.title, assetId: project.id };
        throw new Error(`“${project.title}”缺少可读取的内容`);
    }
    if (!media) throw new Error("项目资产不可用");
    if (media.kind === "text") return { kind: "text", content: media.data.content, title: media.title, assetId: media.id };
    if (media.kind === "video")
        return {
            kind: "video",
            url: projectAssetMediaUrl(media.data.storageKey, media.data.url),
            storageKey: media.data.storageKey,
            title: media.title,
            width: media.data.width,
            height: media.data.height,
            durationMs: media.data.durationMs,
            bytes: media.data.bytes,
            mimeType: media.data.mimeType,
            assetId: media.id,
        };
    if (media.kind === "audio")
        return {
            kind: "audio",
            url: projectAssetMediaUrl(media.data.storageKey, media.data.url),
            storageKey: media.data.storageKey,
            title: media.title,
            durationMs: media.data.durationMs,
            bytes: media.data.bytes,
            mimeType: media.data.mimeType,
            assetId: media.id,
        };
    if (media.kind === "image") return { kind: "image", dataUrl: projectAssetMediaUrl(media.data.storageKey, media.data.dataUrl), storageKey: media.data.storageKey, title: media.title, assetId: media.id };
    throw new Error("当前项目资产不能直接插入画布");
}

function projectAssetMediaUrl(storageKey?: string, fallback = "") {
    const resourceId = resourceIdFromStorageKey(storageKey);
    return resourceId ? resourceFileUrl(resourceId) : fallback;
}

export function projectCharacterToInsertPayload(asset: ProjectAsset): InsertAssetPayload {
    if (!asset.character) throw new Error("项目角色信息不完整");
    const card = asset.character;
    const definition = card.definition;
    const cover =
        card.representations.find((representation) => representation.role === "turnaround_sheet") ||
        card.representations.find((representation) => representation.role === "primary") ||
        card.representations.find((representation) => representation.role === "front");
    return {
        kind: "character",
        title: asset.title,
        assetId: asset.id,
        versionId: card.versionId,
        prompt: compileCharacterReferencePrompt(asset.title, definition),
        aliases: Array.isArray(definition.aliases) ? definition.aliases.filter((alias): alias is string => typeof alias === "string") : [],
        definition,
        coverUrl: cover ? resourceFileUrl(cover.resourceId) : undefined,
        visualStatus: card.visualStatus,
        voiceStatus: card.voiceStatus,
        voiceName: card.voice?.profile.name,
        voiceProfile: card.voice
            ? {
                  name: card.voice.profile.name,
                  provider: card.voice.profile.provider,
                  language: card.voice.profile.language,
                  timbre: card.voice.profile.timbre,
              }
            : undefined,
        voiceInstructions: card.voice?.instructions,
    };
}
