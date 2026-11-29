import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { createCanvasOwnerLifetime } from "@/pages/canvas/canvas-owner-epoch";
import { buildCanvasAssetPayloadNode } from "@/pages/canvas/canvas-upload-asset-payload";
import { useCanvasUploadDnd } from "@/pages/canvas/use-canvas-upload-dnd";
import { CanvasNodeType } from "@/types/canvas";
import { http } from "@/services/api/request";
import { resourceFileUrl } from "@/services/api/resources";
import { useAssetStore, type AudioAsset } from "@/stores/use-asset-store";
import { useOperationProgress } from "@/stores/use-operation-progress";
import { ensureSharedMediaPayload } from "./shared-media-payload";
import { isMujiangSharedWorkspace, sharedUploadReceipt } from "./shared-workspace";
import { startSharedUploadFeedback } from "./upload-feedback";

const savedOverride = process.env.VITE_MUJIANG_SHARED_WORKSPACE;
const originals = { fetch: globalThis.fetch, get: http.get, post: http.post, put: http.put };
afterEach(() => {
    globalThis.fetch = originals.fetch;
    http.get = originals.get;
    http.post = originals.post;
    http.put = originals.put;
    if (savedOverride === undefined) delete process.env.VITE_MUJIANG_SHARED_WORKSPACE;
    else process.env.VITE_MUJIANG_SHARED_WORKSPACE = savedOverride;
});

describe("shared workspace boundary and upload receipts", () => {
    const page = (description: string) => ({ querySelector: () => ({ getAttribute: () => description }) }) as unknown as Document;
    const branded = page("幕匠 Studio TV，本地 AI 漫剧与短剧创作工作台");
    test("stock page, branded entry and explicit overrides", () => {
        assert.equal(isMujiangSharedWorkspace("", page("BeefTV")), false);
        assert.equal(isMujiangSharedWorkspace("", branded), true);
        assert.equal(isMujiangSharedWorkspace("", page("幕匠 Studio TV，本地 AI 漫剧与短剧创作工作台。")), true);
        assert.equal(isMujiangSharedWorkspace("false", branded), false);
        assert.equal(isMujiangSharedWorkspace("true", page("BeefTV")), true);
    });
    test("reports cache, pending asset link and confirmed writes independently", () => {
        assert.equal(sharedUploadReceipt("image:local", true), "已缓存到本机，等待后端保存");
        assert.equal(sharedUploadReceipt(undefined, false), "等待后端保存");
        assert.equal(sharedUploadReceipt("resource:r", false), "资源文件已保存到服务端，素材关联待重试");
        assert.equal(sharedUploadReceipt("resource:r", true), "服务端已保存");
    });
    test("a cached file leaves a dismissible backend receipt after the upload handler exits", () => {
        const operation = startSharedUploadFeedback("offline.png");
        const entry = () => Object.values(useOperationProgress.getState().entries).find((item) => item.title === "后端保存 · offline.png");
        assert.equal(entry()?.detail, "等待后端保存");
        operation.finish("image:local-file", false);
        operation.close();
        assert.equal(entry()?.detail, "已缓存到本机，等待后端保存");
        assert.equal(entry()?.phase, "error");
        useOperationProgress.getState().remove(entry()!.id);
    });
});

describe("asset picker insertion", () => {
    test("existing resource image keeps its key alongside a transient preview", async () => {
        process.env.VITE_MUJIANG_SHARED_WORKSPACE = "true";
        http.get = (async () => ({ resource: { id: "scene", status: "ready", kind: "image" } })) as typeof http.get;
        const node = await buildCanvasAssetPayloadNode({ kind: "image", title: "scene", dataUrl: "blob:expired", url: "blob:expired", storageKey: "resource:scene", width: 60, height: 40 }, { x: 0, y: 0 });
        assert.equal(node.metadata?.storageKey, "resource:scene");
        assert.equal(node.metadata?.content, resourceFileUrl("scene"));
    });
    test("missing, deleted and wrong-kind resources stop insertion before node creation", async () => {
        process.env.VITE_MUJIANG_SHARED_WORKSPACE = "true";
        const insert = () => buildCanvasAssetPayloadNode({ kind: "video", title: "clip", storageKey: "resource:clip", url: "" }, { x: 0, y: 0 });
        http.get = async () => { throw new Error("404"); };
        await assert.rejects(insert(), /重新选择源文件/);
        for (const resource of [{ id: "clip", status: "deleted", kind: "video" }, { id: "clip", status: "ready", kind: "image" }]) {
            http.get = (async () => ({ resource })) as typeof http.get;
            await assert.rejects(insert(), /重新选择源文件/);
        }
    });
    test("explicit opt out retains upstream URL-only audio", async () => {
        process.env.VITE_MUJIANG_SHARED_WORKSPACE = "false";
        const node = await buildCanvasAssetPayloadNode({ kind: "audio", title: "music", url: "https://example.test/file.wav" }, { x: 0, y: 0 });
        assert.equal(node.metadata?.storageKey, undefined);
        assert.equal(node.metadata?.content, "https://example.test/file.wav");
    });
    test("cross-origin URL resembling a resource must supply original bytes", async () => {
        let reads = 0;
        globalThis.fetch = async () => { reads++; throw new TypeError("CORS"); };
        await assert.rejects(ensureSharedMediaPayload({ kind: "video", title: "clip", url: "https://example.test/api/resources/foreign/file" }), /重新选择源文件/);
        assert.equal(reads, 1);
    });
    test("rejects an HTML success response in place of media", async () => {
        globalThis.fetch = async () => new Response("<html>login", { headers: { "Content-Type": "text/html" } });
        await assert.rejects(ensureSharedMediaPayload({ kind: "image", title: "picture", dataUrl: "/file" }), /重新选择源文件/);
    });
    test("external media uploads exact bytes and delegates workspace asset binding", async () => {
        let content = "source";
        globalThis.fetch = async () => new Response(content, { headers: { "Content-Type": "audio/wav" } });
        let sent = "";
        const keys: string[] = [];
        http.post = (async (_path: string, data: FormData, config: { headers: Record<string, string> }) => {
            keys.push(config.headers["X-Idempotency-Key"]!);
            sent = await ((data as FormData).get("file") as Blob).text();
            return { resource: { id: "sound", status: "ready", kind: "audio" } };
        }) as typeof http.post;
        const external = { kind: "audio" as const, title: "sound", url: "/file", assetId: "external:eagle:123" };
        const prepared = await ensureSharedMediaPayload(external);
        assert.equal(sent, "source");
        assert.equal(prepared.assetId, undefined);
        assert.ok(prepared.kind === "audio");
        assert.equal(prepared.storageKey, "resource:sound");
        assert.equal(prepared.url, resourceFileUrl("sound"));
        await ensureSharedMediaPayload(external);
        content = "new original";
        await ensureSharedMediaPayload(external);
        assert.ok(keys[0]);
        assert.equal(keys[0], keys[1]);
        assert.notEqual(keys[0], keys[2]);
    });
    test("deletion during upload cannot resurrect the old Asset", async () => {
        const asset: AudioAsset = { id: "old", kind: "audio", title: "old", coverUrl: "", tags: [], createdAt: "", updatedAt: "", data: { url: "/file", mimeType: "audio/wav", bytes: 4 } };
        const previous = useAssetStore.getState().assets;
        useAssetStore.setState({ assets: [asset] });
        try {
            globalThis.fetch = async () => new Response("data", { headers: { "Content-Type": "audio/wav" } });
            http.post = (async () => {
                useAssetStore.setState({ assets: [] });
                return { resource: { id: "r", status: "ready", kind: "audio" } };
            }) as typeof http.post;
            let writes = 0;
            http.put = async () => { writes++; throw new Error("unexpected asset write"); };
            await assert.rejects(ensureSharedMediaPayload({ kind: "audio", url: "/file", title: "old", assetId: "old" }), /重新选择素材/);
            assert.equal(writes, 0);
        } finally {
            useAssetStore.setState({ assets: previous });
        }
    });
    test("failed asset write retries the same asset/resource pair without another upload", async () => {
        process.env.VITE_MUJIANG_SHARED_WORKSPACE = "true";
        const asset: AudioAsset = { id: "retry-audio", kind: "audio", title: "audio", coverUrl: "", tags: [], createdAt: "", updatedAt: "", data: { url: "/source.wav", mimeType: "audio/wav", bytes: 4 } };
        const previous = useAssetStore.getState().assets;
        useAssetStore.setState({ assets: [asset] });
        try {
            globalThis.fetch = async () => new Response("data", { headers: { "Content-Type": "audio/wav" } });
            let uploads = 0;
            http.post = (async () => {
                uploads++;
                return { resource: { id: "retry-resource", status: "ready", kind: "audio" } };
            }) as typeof http.post;
            const payload = { kind: "audio" as const, title: asset.title, url: asset.data.url, assetId: asset.id };
            http.put = async () => { throw new Error("asset write failed"); };
            await assert.rejects(ensureSharedMediaPayload(payload), /asset write failed/);
            let writes = 0;
            http.put = (async (path: string, body: { asset: AudioAsset }) => {
                assert.equal(path, "/assets/retry-audio");
                assert.equal(body.asset.data.storageKey, "resource:retry-resource");
                writes++;
                return { asset: { id: asset.id } };
            }) as typeof http.put;
            http.get = (async () => ({ resource: { id: "retry-resource", status: "ready", kind: "audio" } })) as typeof http.get;
            const prepared = await ensureSharedMediaPayload(payload);
            assert.equal(writes, 1);
            assert.equal(uploads, 1);
            assert.equal(prepared.assetId, asset.id);
        } finally {
            useAssetStore.setState({ assets: previous });
        }
    });
});

test("online URL dialog preserves node count, replacement contents and generation on unreadable HTTPS", async () => {
    process.env.VITE_MUJIANG_SHARED_WORKSPACE = "true";
    globalThis.fetch = async () => { throw new TypeError("CORS"); };
    const original = createCanvasNode(CanvasNodeType.Image, { x: 10, y: 10 }, { content: "keep", storageKey: "resource:existing" });
    for (const target of [null, { nodeId: original.id }]) {
        const nodesRef = { current: [original] };
        let mutations = 0;
        let handleImportUrl!: ReturnType<typeof useCanvasUploadDnd>["handleImportUrl"];
        const mutate = () => { mutations++; };
        function Harness() {
            handleImportUrl = useCanvasUploadDnd({
                canvasId: "test", canvasIdRef: { current: "test" }, lifetime: createCanvasOwnerLifetime(),
                mountedRef: { current: true }, nodesRef, uploadTargetRef: { current: target },
                getCanvasCenter: () => ({ x: 0, y: 0 }), setNodes: mutate, onCancelNodeGeneration: mutate,
                persistMediaNode: async () => { mutate(); return true; },
            } as unknown as Parameters<typeof useCanvasUploadDnd>[0]).handleImportUrl;
            return null;
        }
        renderToStaticMarkup(createElement(Harness));
        await assert.rejects(handleImportUrl("https://example.test/missing.png", "image"), /重新选择源文件/);
        const tray = Object.values(useOperationProgress.getState().entries).find((item) => item.title === "导入素材 · missing.png");
        assert.match(tray?.detail || "", /重新选择源文件/);
        useOperationProgress.getState().remove(tray!.id);
        assert.equal(mutations, 0);
        assert.deepEqual(nodesRef.current, [original]);
        assert.equal(original.metadata?.content, "keep");
    }
});
