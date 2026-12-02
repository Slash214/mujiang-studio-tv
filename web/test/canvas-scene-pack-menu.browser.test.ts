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
    await menu.getByRole("menuitem", { name: "场景包", exact: true }).waitFor({ state: "visible", timeout: 5000 });
    expect(await menu.getByRole("menuitem", { name: "出方位图" }).count()).toBe(0);
    expect(await menu.getByRole("menuitem", { name: "生成场景包" }).count()).toBe(0);
}, 30_000);

test("场景包 opens one dialog; 参考室内图出方位 picks an existing interior and palette", async () => {
    await openImageTools(1280);
    await page.getByRole("menu").getByRole("menuitem", { name: "场景包", exact: true }).click();
    expect((await calls()).opened).toEqual(["scene-master"]);

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("tab", { name: "生成新角度" }).getAttribute("aria-selected")).resolves.toBe("true");
    expect(await dialog.getByRole("tab").allInnerTexts()).toEqual(["生成新角度", "参考室内图出方位", "归入已有图"]);
    await dialog.getByRole("tab", { name: "参考室内图出方位" }).click();
    await dialog.getByRole("tabpanel").getByRole("combobox").selectOption("scene-interior");
    await dialog.getByPlaceholder("例如白墙、红黄色带").fill(" 青石灰墙 ");
    await dialog.getByRole("button", { name: "生成方位图" }).click();

    expect((await calls()).existing).toEqual([{ interiorId: "scene-interior", palette: "青石灰墙" }]);
    await expect(page.getByRole("dialog").count()).resolves.toBe(0);
}, 30_000);

async function openAssignTab() {
    await openImageTools(1280);
    await page.getByRole("menu").getByRole("menuitem", { name: "场景包", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("tab", { name: "归入已有图" }).click();
    return dialog;
}

test("归入已有图: two canvas images join the master's pack with the same metadata format", async () => {
    const dialog = await openAssignTab();
    await dialog.getByRole("checkbox", { name: "归入：场景包_窗边" }).check();
    await dialog.getByRole("checkbox", { name: "归入：场景包_俯视" }).check();
    // 「俯视」按图名自动选好方向；「窗边」是自定义名称。
    expect(await dialog.getByLabel("场景包_俯视 的角度名").inputValue()).toBe("俯视");
    expect(await dialog.getByLabel("场景包_窗边 的角度名").inputValue()).toBe("场景包_窗边");
    await dialog.getByLabel("场景包_窗边 的角度名").fill("窗边");
    await dialog.getByRole("button", { name: "归入 2 张" }).click();
    await expect(page.getByRole("dialog").count()).resolves.toBe(0);

    const nodes = (await calls()).nodes;
    const pack = nodes[0].metadata?.scenePack;
    expect(pack).toMatchObject({ role: "master", label: "场景_石板街_雷兽过后" });
    const byId = Object.fromEntries(nodes.map(node => [node.id, node.metadata]));
    expect(byId["pack-window"]).toMatchObject({ sceneMasterId: "scene-master", scenePack: { packId: pack!.packId, role: "angle", label: "窗边" } });
    expect(byId["pack-window"]?.scenePack?.direction).toBeUndefined();
    expect(byId["pack-overhead"]).toMatchObject({ sceneMasterId: "scene-master", sceneDirection: "overhead", scenePack: { packId: pack!.packId, role: "angle", label: "俯视", direction: "top" } });
}, 30_000);

test("归入已有图: an image from another pack asks to move first and stays put on cancel", async () => {
    const dialog = await openAssignTab();
    await dialog.getByText("属于：铁匠铺内").waitFor({ state: "visible", timeout: 5000 });
    await dialog.getByRole("checkbox", { name: "归入：铁匠铺门口_反打" }).check();
    await dialog.getByRole("button", { name: "归入 1 张" }).click();
    const confirm = page.getByRole("dialog").filter({ hasText: "移动到这个场景包？" });
    await confirm.getByText("「铁匠铺门口_反打」将从「铁匠铺内」移到「场景_石板街_雷兽过后」").waitFor({ state: "visible", timeout: 5000 });
    await confirm.getByRole("button", { name: /^取\s*消$/ }).click();
    expect((await calls()).nodes.find(node => node.id === "forge-reverse")?.metadata?.scenePack?.packId).toBe("pack-interior");

    await dialog.getByRole("button", { name: "归入 1 张" }).click();
    await page.getByRole("dialog").filter({ hasText: "移动到这个场景包？" }).getByRole("button", { name: "确认移动" }).click();
    await page.waitForFunction(() => (window as unknown as { scenePackCalls: ScenePackHarnessCalls }).scenePackCalls.nodes
        .find(node => node.id === "forge-reverse")?.metadata?.sceneMasterId === "scene-master");
    await page.getByRole("dialog").filter({ hasText: "场景包 ·" }).waitFor({ state: "hidden", timeout: 5000 });
    const moved = (await calls()).nodes.find(node => node.id === "forge-reverse")?.metadata;
    expect(moved).toMatchObject({ sceneMasterId: "scene-master", sceneDirection: "reverse", scenePack: { role: "angle", label: "反打", direction: "S" } });
    expect(moved?.scenePack?.packId).not.toBe("pack-interior");
}, 30_000);
