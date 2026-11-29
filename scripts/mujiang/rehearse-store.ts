// Bundled only for the disposable browser rehearsal.
import { IMAGE_FILES_STORE_NAME, MEDIA_FILES_STORE_NAME, localForageInstance, localForageStorageForScope } from "../../web/src/lib/localforage-storage";
import { setWorkspaceStorageScope } from "../../web/src/lib/user-scope";
import { parseAssetRecord } from "../../web/src/lib/asset-record";
import { serializeAssetStorageDocument } from "../../web/src/lib/asset-storage-revision";
import { markAssetStoreDraftForScope, flushAssetStoreDraftWrites } from "../../web/src/stores/asset-store-drafts";

type Fixture = {
    manifest: { scope: string; assets: { state: { assets: unknown[] } }; folders: unknown[] };
    blobs: { key: string; mime: string; base64: string }[];
};

async function seedOrigin({ manifest, blobs }: Fixture) {
    const scope = manifest.scope;
    setWorkspaceStorageScope(scope);
    const store = localForageStorageForScope(scope);
    const assets = manifest.assets.state.assets.map(parseAssetRecord);
    await store.setItem("infinite-canvas:asset_store", serializeAssetStorageDocument({
        state: { assets }, storageRevision: 3, version: 0, tombstones: { assets: { "removed-old": 2 } },
    }));
    await store.setItem("infinite-canvas:asset-folders", JSON.stringify(manifest.folders));
    const audio = assets.find(asset => asset.kind === "audio")!;
    await markAssetStoreDraftForScope(scope, audio.id, "upsert", { ...audio, title: "Draft audio" });
    await markAssetStoreDraftForScope(scope, "generation_removed", "delete");
    await flushAssetStoreDraftWrites(scope);
    for (const row of blobs) {
        const bytes = Uint8Array.from(atob(row.base64), c => c.charCodeAt(0));
        const name = row.mime.startsWith("image/") ? IMAGE_FILES_STORE_NAME : MEDIA_FILES_STORE_NAME;
        const media = localForageInstance(name);
        await media.setItem(row.key, new Blob([bytes], { type: row.mime }));
        // A different namespace sharing the entire scope prefix must stay private.
        await media.setItem(row.key.replace(scope + ":", scope + ":other:"), new Blob(["foreign"]));
    }
    await localForageStorageForScope(scope + ":other").setItem("infinite-canvas:asset-folders",
        JSON.stringify([{ id: "foreign", name: "Foreign scope" }]));
}

Object.assign(globalThis, { seedOrigin });
