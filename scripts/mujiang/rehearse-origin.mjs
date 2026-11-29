// Seed and export a new isolated Chromium IndexedDB on an ephemeral loopback origin.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const require = createRequire(new URL("../../web/package.json", import.meta.url));
const { chromium } = require("playwright");
const { build } = await import(pathToFileURL(require.resolve("vite")));
const [bundle] = await build({
    configFile: false, root: fileURLToPath(new URL("../../web/", import.meta.url)), publicDir: false,
    resolve: { alias: { "@": fileURLToPath(new URL("../../web/src/", import.meta.url)) } },
    build: { write: false, lib: { entry: fileURLToPath(new URL("rehearse-store.ts", import.meta.url)),
        name: "RehearsalStore", formats: ["iife"] } },
});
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
        page.on("pageerror", error => console.error(error.message));
        await page.goto("http://127.0.0.1:" + server.address().port);
        await page.addScriptTag({ content: bundle.output[0].code });
        await page.evaluate(data => window.seedOrigin(data), { manifest, blobs });
        // Only the manual directory picker is substituted. The browser performs all file writes.
        await page.evaluate(() => { window.showDirectoryPicker = () => navigator.storage.getDirectory(); });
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
