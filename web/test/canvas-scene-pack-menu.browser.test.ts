import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

import type { ScenePackHarnessCalls } from "./fixtures/canvas-scene-pack-menu-harness";

let browser: Browser;
let page: Page;
let script: string;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/canvas-scene-pack-menu-harness.tsx"],
        target: "browser", format: "esm",
        define: {
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
            "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [{ name: "alias", setup(builder) {
            builder.onLoad({ filter: /src\/components\/model-logo\.tsx$/ }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
            builder.onLoad({ filter: /\.(css|svg|png|jpe?g|gif|webp|woff2?)$/ }, () => ({ contents: "export default ''", loader: "js" }));
            builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs[0].text();
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", (error) => console.error(error.message));
    await page.route("https://beeftv-scene-pack.test/**", (route) => route.fulfill(new URL(route.request().url()).pathname === "/app.js"
        ? { contentType: "text/javascript", body: script }
        : { contentType: "text/html", body: '<div id="root"></div><script type="module">import { mountScenePackMenuHarness } from "/app.js"; mountScenePackMenuHarness(document.getElementById("root"), Number(new URLSearchParams(location.search).get("width") || 1280));</script>' }));
}, 60_000);

afterAll(async () => { await browser?.close(); });

const calls = () => page.evaluate(() => (window as unknown as { scenePackCalls: ScenePackHarnessCalls }).scenePackCalls);

async function openImageTools(width: number) {
    await page.goto(`https://beeftv-scene-pack.test/?width=${width}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "图片工具" }).click({ timeout: 5000 });
}

test("wide canvas: image tools menu offers a single 场景包 entry for a scene master", async () => {
    await openImageTools(1280);
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "场景包", exact: true }).isVisible()).resolves.toBe(true);
    expect(await menu.getByRole("menuitem", { name: "出方位图" }).count()).toBe(0);
    expect(await menu.getByRole("menuitem", { name: "生成场景包" }).count()).toBe(0);
}, 30_000);

test("场景包 opens one dialog with 生成新角度 and 从画布选已有图 tabs; the canvas tab picks an existing interior", async () => {
    await openImageTools(1280);
    await page.getByRole("menu").getByRole("menuitem", { name: "场景包", exact: true }).click();
    expect((await calls()).opened).toEqual(["scene-master"]);

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("tab", { name: "生成新角度" }).getAttribute("aria-selected")).resolves.toBe("true");
    await dialog.getByRole("tab", { name: "从画布选已有图" }).click();
    await dialog.getByRole("combobox").selectOption("scene-interior");
    await dialog.getByPlaceholder("例如白墙、红黄色带").fill(" 青石灰墙 ");
    await dialog.getByRole("button", { name: "生成方位图" }).click();

    expect((await calls()).existing).toEqual([{ interiorId: "scene-interior", palette: "青石灰墙" }]);
    await expect(page.getByRole("dialog").count()).resolves.toBe(0);
}, 30_000);
