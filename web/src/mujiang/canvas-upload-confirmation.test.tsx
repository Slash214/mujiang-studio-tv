import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "antd";
import { renderToStaticMarkup } from "react-dom/server";
import type { SetStateAction } from "react";
import { getActiveUserScope } from "@/lib/user-scope";
import { useCanvasNodeEditor } from "@/pages/canvas/use-canvas-node-editor";
import { useCanvasUpload } from "@/pages/canvas/use-canvas-upload";
import { http } from "@/services/api/request";
import { getLocalMediaBlob } from "@/services/local-media-repository";
import { createCanvasPageUiStore } from "@/stores/canvas/use-canvas-page-ui-store";
import { peekAssetStoreDraft, resetAssetStoreDraftsForTests, useAssetStore, type AudioAsset } from "@/stores/use-asset-store";
import { useOperationProgress } from "@/stores/use-operation-progress";
import type { CanvasNodeData } from "@/types/canvas";

const initial = { post: http.post, put: http.put, shared: process.env.VITE_MUJIANG_SHARED_WORKSPACE };
// Four mono, 8-bit PCM samples at 8 kHz.
const wav = Buffer.from("UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQQAAACAgYB/", "base64");
afterEach(async () => {
    http.post = initial.post;
    http.put = initial.put;
    if (initial.shared === undefined) delete process.env.VITE_MUJIANG_SHARED_WORKSPACE;
    else process.env.VITE_MUJIANG_SHARED_WORKSPACE = initial.shared;
    await resetAssetStoreDraftsForTests();
    useAssetStore.setState({ assets: [] });
    useOperationProgress.setState({ entries: {} });
});

function openCanvas(canvasId: string) {
    process.env.VITE_MUJIANG_SHARED_WORKSPACE = "true";
    const nodesRef = { current: [] as CanvasNodeData[] };
    let rendered: CanvasNodeData[] = [];
    const setNodes = (value: SetStateAction<CanvasNodeData[]>) => {
        rendered = typeof value === "function" ? value(rendered) : value;
        nodesRef.current = rendered;
    };
    const options = { pageUi: createCanvasPageUiStore(), canvasId, nodesRef, setNodes };
    let upload!: ReturnType<typeof useCanvasUpload>;
    let editor!: ReturnType<typeof useCanvasNodeEditor>;
    function Harness() {
        upload = useCanvasUpload({
            ...options, connectionsRef: { current: [] }, selectedNodeIdsRef: { current: new Set() },
            getCanvasCenter: () => ({ x: 0, y: 0 }), screenToCanvas: (x, y) => ({ x, y }),
            setConnections: () => {},
        });
        editor = useCanvasNodeEditor(options);
        return null;
    }
    renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><App><Harness /></App></QueryClientProvider>);
    return { upload, editor, nodesRef };
}

test("unconfirmed upload returns false and keeps the original bytes and unacknowledged asset draft", async () => {
    const { upload, nodesRef } = openCanvas("cached-audio");
    const file = new File([wav], "cache.wav", { type: "audio/wav" });
    http.post = async () => { throw new Error("offline"); };
    const confirmed = await upload.handleUploadFiles([file]);
    assert.equal(nodesRef.current.length, 1);
    const node = nodesRef.current[0]!;
    // status settles the local media and fences stale generation/rebase writes. The
    // browser key and unacknowledged Asset draft identify the pending backend save.
    assert.equal(node.metadata?.status, "success");
    assert.equal(node.metadata?.fileUpload, undefined);
    const key = node.metadata?.storageKey;
    assert.ok(key?.startsWith("audio:"));
    const blob = await getLocalMediaBlob(key!);
    assert.ok(blob);
    assert.deepEqual(await blob.arrayBuffer(), await file.arrayBuffer());
    assert.ok(node.metadata?.content?.startsWith("blob:"));
    const pendingAssetId = node.metadata?.assetId;
    assert.ok(pendingAssetId);
    const draft = peekAssetStoreDraft(getActiveUserScope(), pendingAssetId);
    assert.equal(draft?.kind, "upsert");
    assert.ok(draft?.asset?.kind === "audio");
    assert.equal(draft.asset.data.storageKey, key);
    assert.equal(confirmed, false);
    http.post = (async (path: string, form: FormData) => {
        assert.equal(path, "/resources");
        assert.deepEqual(await (form.get("file") as Blob).arrayBuffer(), await file.arrayBuffer());
        return { resource: { id: "recovered", status: "ready", kind: "audio", size: file.size, mimeType: file.type } };
    }) as typeof http.post;
    http.put = (async (_path: string, { asset }: { asset: AudioAsset }) => ({ asset: { id: asset.id } })) as typeof http.put;
    const retried = await upload.replaceNodeMedia(node.id, new File([blob], file.name, { type: file.type }));
    assert.equal(retried, true);
    assert.equal(nodesRef.current.length, 1);
    assert.equal(nodesRef.current[0]!.id, node.id);
    assert.equal(nodesRef.current[0]!.metadata?.storageKey, "resource:recovered");
    const boundId = nodesRef.current[0]!.metadata?.assetId;
    assert.ok(boundId);
    assert.equal(peekAssetStoreDraft(getActiveUserScope(), boundId), undefined);
});

test("failed asset write keeps the resource, then Save to assets retries the same binding without re-upload", async () => {
    const { upload, editor, nodesRef } = openCanvas("ready-audio");
    const file = new File([wav], "ready.wav", { type: "audio/wav" });
    let uploads = 0;
    http.post = (async (path: string) => {
        assert.equal(path, "/resources");
        uploads++;
        return { resource: { id: "ready-audio", status: "ready", kind: "audio", mimeType: file.type, size: file.size } };
    }) as typeof http.post;
    const writes: { path: string; asset: AudioAsset }[] = [];
    http.put = (async (path: string, { asset }: { asset: AudioAsset }) => {
        writes.push({ path, asset });
        if (writes.length === 1) throw new Error("asset write unavailable");
        return { asset: { id: asset.id } };
    }) as typeof http.put;
    const confirmed = await upload.handleUploadFiles([file]);
    const [node] = nodesRef.current;
    assert.ok(node);
    // Here the blob upload succeeded but the node has no confirmed Asset binding.
    assert.equal(node.metadata?.status, "success");
    assert.equal(node.metadata?.fileUpload, undefined);
    assert.equal(node.metadata?.storageKey, "resource:ready-audio");
    assert.equal(node.metadata?.assetId, undefined);
    const draftId = writes[0]!.asset.id;
    assert.equal(peekAssetStoreDraft(getActiveUserScope(), draftId)?.kind, "upsert");
    await editor.saveNodeAsset(node);
    assert.equal(nodesRef.current.length, 1);
    assert.equal(nodesRef.current[0]!.id, node.id);
    assert.equal(nodesRef.current[0]!.metadata?.assetId, draftId);
    assert.equal(nodesRef.current[0]!.metadata?.storageKey, node.metadata?.storageKey);
    assert.equal(peekAssetStoreDraft(getActiveUserScope(), draftId), undefined);
    assert.deepEqual(writes.map(({ path, asset }) => [path, asset.id, asset.data.storageKey]), Array(2).fill([`/assets/${draftId}`, draftId, "resource:ready-audio"]));
    assert.equal(uploads, 1);
    assert.equal(confirmed, false);
});
