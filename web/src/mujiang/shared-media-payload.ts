import type { InsertAssetPayload } from "@/lib/canvas/asset-insert-payload";
import { extractOwnedResourceId } from "@/lib/canvas/canvas-resource-id";
import { parseWorkspaceAssetPayloads } from "@/lib/workspace-asset-normalize";
import { getActiveUserScope } from "@/lib/user-scope";
import { refreshResource, resourceFileUrl, resourceStorageKey, uploadResourceFile, type RemoteResource } from "@/services/api/resources";
import { lookupWorkspaceAssetsByIds } from "@/services/api/workspace-assets";
import { getImageBlob } from "@/services/image-storage";
import { getLocalMediaBlob } from "@/services/local-media-repository";
import { persistWorkspaceAssetLink } from "@/services/workspace-asset-repository";
import { peekAssetStoreDraft, useAssetStore, type Asset } from "@/stores/use-asset-store";
import { startOperation } from "@/stores/use-operation-progress";

type Media = Extract<InsertAssetPayload, { kind: "audio" | "video" | "image" }>;
type MediaAsset = Extract<Asset, { kind: Media["kind"] }>;
const sourceChanged = () => new Error("素材已删除或原件已变更，请重新选择素材");
const originalMissing = () => new Error("无法读取素材原件，请重新选择源文件");

function sourceUrl(media: Media) {
    return media.url || (media.kind === "image" ? media.dataUrl : "");
}

function resourceId(key: string | undefined, url: string) {
    if (key?.startsWith("resource:")) return extractOwnedResourceId(key);
    const id = extractOwnedResourceId(undefined, url);
    if (!id) return "";
    const base = typeof location === "undefined" ? "http://localhost" : location.href;
    const candidate = new URL(url, base);
    const expected = new URL(resourceFileUrl(id), base);
    return candidate.origin === expected.origin && candidate.pathname === expected.pathname ? id : "";
}

function assetUrl(asset: MediaAsset) {
    return asset.kind === "image" ? asset.data.dataUrl : asset.data.url;
}

async function readOriginal(media: Media) {
    if (media.storageKey && !media.storageKey.startsWith("resource:")) {
        const cached = await (media.kind === "image" ? getImageBlob : getLocalMediaBlob)(media.storageKey);
        if (cached?.size) return cached;
    }
    const url = sourceUrl(media);
    if (!url || !/^(?:https?:|blob:|data:|\/)/i.test(url)) throw originalMissing();
    try {
        const response = await fetch(url, { credentials: "same-origin" });
        if (!response.ok) throw originalMissing();
        const blob = await response.blob();
        if (!blob.size || (blob.type && blob.type !== "application/octet-stream" && !blob.type.startsWith(media.kind + "/"))) throw originalMissing();
        return blob;
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        throw originalMissing();
    }
}

function localAsset(id: string) {
    return useAssetStore.getState().assets.find((asset) => asset.id === id);
}

export async function sharedOnlineMediaReference(kind: Media["kind"], url: string) {
    const title = new URL(url).pathname.split("/").pop() || "在线素材";
    const payload = kind === "image" ? { kind, url, dataUrl: url, title } : { kind, url, title };
    const saved = await ensureSharedMediaPayload(payload);
    if (saved.kind === "text" || saved.kind === "character" || !saved.storageKey) throw originalMissing();
    return { content: sourceUrl(saved), storageKey: saved.storageKey, bytes: saved.bytes, mimeType: saved.mimeType };
}

function assertSameMedia(live: Asset | undefined, original: MediaAsset, storageKey: string) {
    if (!live || live.kind !== original.kind) throw sourceChanged();
    if (live.data.storageKey !== storageKey &&
        (live.data.storageKey !== original.data.storageKey || assetUrl(live) !== assetUrl(original))) throw sourceChanged();
    return live;
}

export async function ensureSharedMediaPayload(payload: InsertAssetPayload): Promise<InsertAssetPayload> {
    if (payload.kind === "text" || payload.kind === "character") return payload;
    try {
        return await ensureMediaResource(payload);
    } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
            startOperation(`导入素材 · ${payload.title}`).fail(error instanceof Error ? error.message : "无法导入原件，请重新选择源文件");
        }
        throw error;
    }
}

async function ensureMediaResource(payload: Media): Promise<Media> {
    // External picker IDs describe the source catalog. The existing canvas insertion flow
    // creates the workspace Asset after the node's owner is checked.
    const assetId = payload.assetId?.startsWith("external:") ? undefined : payload.assetId;
    const before = assetId ? localAsset(assetId) : undefined;
    const asset = before ?? (assetId ? parseWorkspaceAssetPayloads((await lookupWorkspaceAssetsByIds([assetId])).assets).find((row) => row.id === assetId) : undefined);
    if (assetId && (!asset || asset.kind !== payload.kind)) throw sourceChanged();
    const mediaAsset = asset as MediaAsset | undefined;
    let id = resourceId(payload.storageKey, sourceUrl(payload));
    const assetResource = mediaAsset && resourceId(mediaAsset.data.storageKey, assetUrl(mediaAsset));
    if (assetResource && id && id !== assetResource) throw sourceChanged();
    if (mediaAsset && !assetResource && (mediaAsset.data.storageKey || assetUrl(mediaAsset)) !== (payload.storageKey || sourceUrl(payload))) throw sourceChanged();
    id = assetResource || id;
    let resource: RemoteResource;
    if (id) {
        try {
            resource = await refreshResource(id);
            if (resource.id !== id || resource.status !== "ready" || resource.kind !== payload.kind) throw originalMissing();
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") throw error;
            throw new Error("无法确认服务端原件，请检查连接或重新选择源文件", { cause: error });
        }
    } else {
        const blob = await readOriginal(payload);
        let idempotencyKey = payload.storageKey;
        if (!idempotencyKey) {
            if (!globalThis.crypto?.subtle) throw new Error("请使用 HTTPS 或 localhost 导入外部原件，或重新选择本地源文件");
            const { archiveContentDigest } = await import("@/lib/canvas/canvas-archive-restore");
            idempotencyKey = `mujiang:${payload.kind}:${await archiveContentDigest(blob)}`;
        }
        resource = await uploadResourceFile(blob, payload.kind, {
            fileName: payload.title,
            idempotencyKey,
            width: "width" in payload ? payload.width : undefined,
            height: "height" in payload ? payload.height : undefined,
            durationMs: "durationMs" in payload ? payload.durationMs : undefined,
        });
        id = extractOwnedResourceId(resourceStorageKey(resource.id || ""));
        if (!id || resource.status !== "ready" || resource.kind !== payload.kind) throw new Error("服务端尚未确认保存原件，请稍后重试");
    }
    const url = resourceFileUrl(id);
    const storageKey = resourceStorageKey(id);
    if (assetId && mediaAsset) {
        const draft = peekAssetStoreDraft(getActiveUserScope(), assetId);
        if (draft?.kind === "delete") throw sourceChanged();
        const live = localAsset(assetId);
        const current = before || live ? assertSameMedia(live, mediaAsset, storageKey) : mediaAsset;
        if (current.data.storageKey !== storageKey || current.pendingRemoteUpload || draft) {
            const patch = {
                data: current.kind === "image" ? { ...current.data, storageKey, dataUrl: url } : { ...current.data, storageKey, url },
                pendingRemoteUpload: false,
                remoteUploadError: undefined,
                metadata: { ...current.metadata, resourceKey: storageKey },
                coverUrl: current.kind === "image" ? url : current.coverUrl,
            };
            if (live) useAssetStore.getState().updateAsset(assetId, patch);
            await persistWorkspaceAssetLink({ asset: { ...current, ...patch } as MediaAsset });
            if (live) {
                const after = localAsset(assetId);
                if (after?.kind !== payload.kind || after.data.storageKey !== storageKey) throw sourceChanged();
            }
        }
    }
    // The upstream image builder chooses its URL-only branch before its storageKey branch.
    const metadata = { assetId, storageKey, bytes: resource.size || payload.bytes, mimeType: resource.mimeType || payload.mimeType };
    if (payload.kind === "audio") return { ...payload, ...metadata, url };
    const size = { width: resource.width || payload.width, height: resource.height || payload.height };
    return payload.kind === "image" ? { ...payload, ...metadata, ...size, url: undefined, dataUrl: url } : { ...payload, ...metadata, ...size, url };
}
