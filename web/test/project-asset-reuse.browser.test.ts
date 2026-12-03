import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

/** 走查 #17、#18：底部资产管理有项目资产页签；图片节点能直接存为项目资产。真实组件在浏览器里点。 */
let browser: Browser;
let page: Page;
let script: string;

const harnessHtml = "<div id=\"root\"></div><script type=\"module\">import { mountProjectAssetReuseHarness } from \"/app.js\"; mountProjectAssetReuseHarness(document.getElementById(\"root\"));</script>";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/project-asset-reuse-harness.tsx"],
        target: "browser", format: "esm",
        define: {
            "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": "\"production\"",
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": "\"true\"", "import.meta.env.VITE_CANVAS_BACKEND_URL": "\"/api\"", "process.env.NODE_ENV": "\"production\"",
        },
        plugins: [{ name: "alias", setup(builder) {
            builder.onLoad({ filter: /src[\\/]components[\\/]model-logo\.tsx$/ }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
            builder.onLoad({ filter: /\.(css|svg|png|jpe?g|gif|webp|woff2?)$/ }, () => ({ contents: "export default ''", loader: "js" }));
            builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs[0].text();
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (error) => console.error(error.message));
    await page.route("https://beeftv-assets.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: 404, data: null, msg: "未模拟", reason: "not_found" }) });
        return route.fulfill(path === "/app.js" ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: harnessHtml });
    });
}, 90_000);

afterAll(async () => { await browser?.close(); });

const output = async () => JSON.parse((await page.getByTestId("out").textContent()) || "null");

test("资产管理：关联项目的画布有「项目资产」页签，点角色放上画布", async () => {
    await page.goto("https://beeftv-assets.test/?fixture=tray");
    // 计数包含项目资产（3 个角色）和当前画布（1 张图）。
    await page.getByRole("button", { name: "打开素材空间，共 4 项" }).click();
    await page.getByRole("button", { name: "项目资产 3" }).click();
    await page.getByRole("button", { name: /^审讯官，点击插入画布/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=out]")?.textContent?.includes("审讯官"));
    expect(await output()).toEqual({ inserted: ["审讯官"] });
    await page.getByRole("searchbox", { name: "搜索资产" }).fill("小远");
    await expect(page.locator("[data-canvas-asset-row]").count()).resolves.toBe(1);
    await page.getByRole("button", { name: "当前画布 1" }).click();
    await page.getByRole("searchbox", { name: "搜索资产" }).fill("");
    await expect(page.getByRole("button", { name: /^审讯室，点击定位到画布/ }).count()).resolves.toBe(1);
}, 30_000);

test("右键图片：关联项目时显示「存为项目资产」，选「场景」即保存", async () => {
    await page.goto("https://beeftv-assets.test/?fixture=menu");
    await page.getByRole("button", { name: /存为项目资产/ }).click();
    await expect(page.getByText("关键帧、参考图").isVisible()).resolves.toBe(true);
    await page.getByRole("button", { name: /^场景/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=out]")?.textContent?.includes("environment"));
    expect(await output()).toEqual({ saved: ["environment"] });
}, 30_000);

test("未关联项目的画布仍是「资产分类」", async () => {
    await page.goto("https://beeftv-assets.test/?fixture=menu&linked=0");
    await page.getByRole("button", { name: /资产分类/ }).waitFor();
    await expect(page.getByRole("button", { name: /存为项目资产/ }).count()).resolves.toBe(0);
}, 30_000);
