import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";

/**
 * 走查 #19：在一个窗口复制节点，到另一个窗口（「在新窗口打开」的画布）粘贴。
 * 两个真实标签页、真实 IndexedDB；节点带 6MB 内嵌图片，原来的 sessionStorage 方案在这里两头都会失败。
 */
let browser: Browser;
let script: string;
const html = "<script type=\"module\" src=\"/app.js\"></script>";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-clipboard-harness.ts"],
        target: "browser", format: "esm",
        define: { "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": "\"production\"", "process.env.NODE_ENV": "\"production\"" },
        plugins: [{ name: "alias", setup(builder) {
            builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs[0].text();
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
}, 90_000);

afterAll(async () => { await browser?.close(); });

test("窗口 A 复制带大图的节点，窗口 B 按剪贴板标记粘贴出同样的节点", async () => {
    const context = await browser.newContext();
    await context.route("https://beeftv-clipboard.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        return route.fulfill(path === "/app.js" ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: html });
    });
    const canvasA = await context.newPage();
    const canvasB = await context.newPage();
    for (const page of [canvasA, canvasB]) {
        await page.goto("https://beeftv-clipboard.test/canvas");
        await page.waitForFunction(() => typeof window.copyNodes === "function");
    }
    const imageBytes = 6 * 1024 * 1024;
    // 对照：同样的内容写不进 sessionStorage，且 sessionStorage 本来就不跨标签页。
    const sessionStorageFits = await canvasA.evaluate((bytes) => { try { sessionStorage.setItem("probe", "A".repeat(bytes)); return true; } catch { return false; } }, imageBytes);
    expect(sessionStorageFits).toBe(false);

    const marker = await canvasA.evaluate((bytes) => window.copyNodes(bytes), imageBytes);
    expect(await canvasB.evaluate((value) => window.pasteNodes(value), marker)).toEqual({ count: 1, contentLength: imageBytes + "data:image/png;base64,".length });
    expect(await canvasB.evaluate((value) => window.menuPaste(value), marker)).toBe("大图");
    const replacement = await canvasA.evaluate(() => window.copyNodes(1));
    expect(replacement).not.toBe(marker);
    expect(await canvasB.evaluate((value) => window.menuPaste(value), marker)).toBeNull();
    await context.close();
}, 60_000);
