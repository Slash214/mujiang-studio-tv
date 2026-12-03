import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

/**
 * 走查 #15：分镜行「+ 关联」能直接选项目角色；拆分结果里的角色名自动对上项目角色。
 * 真实组件和 hook 在浏览器里跑，断言界面与最终写进分镜行 / 画布的数据。
 */
let browser: Browser;
let page: Page;
let script: string;

const harnessHtml = "<div id=\"root\"></div><script type=\"module\">import { mountStoryboardProjectAssetsHarness } from \"/app.js\"; mountStoryboardProjectAssetsHarness(document.getElementById(\"root\"));</script>";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/storyboard-project-assets-harness.tsx"],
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
    await page.route("https://beeftv-storyboard.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.startsWith("/api/")) return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: 404, data: null, msg: "未模拟", reason: "not_found" }) });
        return route.fulfill(path === "/app.js" ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: harnessHtml });
    });
}, 90_000);

afterAll(async () => { await browser?.close(); });

const output = async () => JSON.parse((await page.getByTestId("out").textContent()) || "null");

test("新画布上关联弹窗直接列出项目角色，点选后放上画布并关联到这一镜", async () => {
    await page.goto("https://beeftv-storyboard.test/?fixture=panel");
    await page.getByText("项目资产", { exact: true }).waitFor();
    // 画布是空的：提示去项目资产里选，而不是「画布暂无可关联…」就结束。
    await expect(page.getByText("画布上还没有素材，可从下方项目资产里选").isVisible()).resolves.toBe(true);
    for (const name of ["林恩", "审讯官", "小远"]) await expect(page.getByRole("button", { name: new RegExp(name) }).isVisible()).resolves.toBe(true);

    await page.getByRole("button", { name: /林恩/ }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=out]")?.textContent?.includes("bindings\":[{"));
    expect(await output()).toEqual({ inserted: ["林恩"], bindings: [{ title: "林恩", role: "character" }] });
    // 放上画布后它出现在「画布可用资产」里，项目资产列表不再重复列出。
    await expect(page.locator("button[aria-pressed=true]", { hasText: "林恩" }).count()).resolves.toBe(1);
    await expect(page.locator("button:not([aria-pressed])", { hasText: "林恩" }).count()).resolves.toBe(0);
    await expect(page.getByText("2 个", { exact: true }).isVisible()).resolves.toBe(true);
}, 30_000);

test("拆分结果只有角色名：自动对上同名或别名的项目角色，角色卡只放上画布一次", async () => {
    await page.goto("https://beeftv-storyboard.test/?fixture=auto-link");
    await page.waitForFunction(() => (JSON.parse(document.querySelector("[data-testid=out]")?.textContent || "{}").characterNodes || []).length === 2);
    await page.waitForTimeout(300);
    const result = await output();
    expect(result.rows).toEqual([
        [["林恩", "lynn", "lynn-v1"], ["审讯官", "interrogator", "interrogator-v1"]],
        // 别名（大小写、空格不同）也能对上；项目里没有的角色保持原样。
        [[" lynn ", "lynn", "lynn-v1"], ["路人甲", null, null]],
    ]);
    expect(result.insertCalls).toBe(1);
    expect(result.characterNodes.map((node: { title: string; assetId: string }) => [node.title, node.assetId]).sort()).toEqual([["审讯官", "interrogator"], ["林恩", "lynn"]]);
    // 放在分镜表下方，不压在表格上。
    expect(result.characterNodes.every((node: { y: number }) => node.y >= 680 && node.y <= 700)).toBe(true);
}, 30_000);

test("插入失败不会写绑定或循环重试，手动重试成功后补全", async () => {
    await page.goto("https://beeftv-storyboard.test/?fixture=auto-link-fail");
    await page.getByText(/角色卡未放上画布/).waitFor();
    expect((await output()).rows[0][0]).toEqual(["林恩", null, null]);
    expect((await output()).insertCalls).toBe(1);
    await page.getByRole("button", { name: "重试关联" }).click();
    await page.waitForFunction(() => document.querySelector("[data-testid=out]")?.textContent?.includes("lynn-v1"));
    expect((await output()).insertCalls).toBe(2);
});

test("等待素材期间切换画布不会写入新画布或使用旧项目查询", async () => {
    await page.goto("https://beeftv-storyboard.test/?fixture=auto-link-fail");
    await page.getByText(/角色卡未放上画布/).waitFor();
    await page.getByRole("button", { name: "切换画布" }).click();
    const result = await output();
    expect(result.insertCalls).toBe(1);
    expect(result.characterNodes).toEqual([]);
    expect(result.rows[0][0]).toEqual(["林恩", null, null]);
});
