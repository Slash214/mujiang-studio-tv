// Seed and export a new isolated Chromium IndexedDB on an ephemeral loopback origin.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const { chromium } = require("playwright");
const [seed, output] = process.argv.slice(2);
const manifest = JSON.parse(await readFile(path.join(seed, "snapshot.json"), "utf8"));
const blobs = await Promise.all(manifest.blobs.map(async row => ({
    ...row, base64: (await readFile(path.join(seed, row.sha256))).toString("base64"),
})));
const server = http.createServer((req, res) => res.end("<!doctype html><title>Origin fixture</title>"));
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
    const browser = await chromium.launch({ channel: process.env.M13_CHROMIUM_CHANNEL || "chrome" });
    try {
        const page = await browser.newPage();
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.evaluate(async ({ manifest, blobs }) => {
            localStorage.setItem("infinite-canvas:active-user-scope", manifest.scope);
            const db = await new Promise((resolve, reject) => {
                const open = indexedDB.open("infinite-canvas", 1);
                open.onupgradeneeded = () => {
                    for (const name of ["app_state", "image_files", "media_files"]) open.result.createObjectStore(name);
                };
                open.onsuccess = () => resolve(open.result);
                open.onerror = () => reject(open.error);
            });
            const tx = db.transaction(Array.from(db.objectStoreNames), "readwrite");
            for (const [key, value] of [["asset_store", manifest.assets], ["asset-folders", manifest.folders]]) {
                tx.objectStore("app_state").put(JSON.stringify(value), "infinite-canvas:" + key + ":user:" + manifest.scope);
            }
            for (const row of blobs) {
                const bytes = Uint8Array.from(atob(row.base64), c => c.charCodeAt(0));
                const store = row.mime.startsWith("image/") ? "image_files" : "media_files";
                tx.objectStore(store).put(new Blob([bytes], { type: row.mime }), row.key);
            }
            await new Promise((resolve, reject) => {
                tx.oncomplete = resolve;
                tx.onabort = () => reject(tx.error);
            });
            db.close();
            // Only substitute the manual directory selection. Writes use Chromium file handles.
            window.showDirectoryPicker = () => navigator.storage.getDirectory();
        }, { manifest, blobs });
        await page.evaluate(await readFile(new URL("export-old-origin.js", import.meta.url), "utf8"));
        const entries = await page.evaluate(async () => {
            const dir = await navigator.storage.getDirectory();
            const entries = [];
            for await (const [name, file] of dir.entries()) {
                entries.push([name, Array.from(new Uint8Array(await (await file.getFile()).arrayBuffer()))]);
            }
            return entries;
        });
        assert.equal(entries.length, blobs.length + 1);
        for (const [name, bytes] of entries) {
            assert.match(name, /^(snapshot\.json|[a-f0-9]{64})$/);
            await writeFile(path.join(output, name), Buffer.from(bytes), { flag: "wx" });
        }
    } finally {
        await browser.close();
    }
} finally {
    server.close();
}
