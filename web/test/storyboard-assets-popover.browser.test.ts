import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";

let browser: Browser;
let page: Page;
let server: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/storyboard-assets-popover-harness.tsx"],
        target: "browser",
        format: "esm",
        define: {
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
            "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [
            {
                name: "stub-vite-glob",
                setup(builder) {
                    builder.onResolve({ filter: /\?raw$/ }, args => ({
                        path: Bun.resolveSync(args.path.slice(0, -4), args.resolveDir), namespace: "test-raw",
                    }));
                    builder.onLoad({ filter: /.*/, namespace: "test-raw" }, async args => ({
                        contents: await Bun.file(args.path).text(), loader: "text",
                    }));
                    builder.onResolve({ filter: /model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
                    builder.onResolve({ filter: /^@\// }, (args) => ({
                        path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir),
                    }));
                    builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({
                        contents: "export function ModelLogo() { return null; }",
                        loader: "js",
                    }));
                },
            },
        ],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const script = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
    const css = (await build.outputs.find((output) => output.path.endsWith(".css"))?.text()) || "";

    server = Bun.serve({
        port: 0,
        fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/app.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
            if (path === "/app.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
            return new Response(
                '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>',
                { headers: { "Content-Type": "text/html; charset=utf-8" } },
            );
        },
    });

    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find(
        (path): path is string => Boolean(path && existsSync(path)),
    );
    browser = await chromium.launch({ headless: true, executablePath });
    page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(server.url.toString(), { waitUntil: "domcontentloaded" });
    await page.getByTestId("canvas-surface").waitFor({ timeout: 10_000 });
}, 120_000);

afterAll(async () => {
    await browser?.close();
    server?.stop(true);
}, 30_000);

test("clicking + 关联 opens the Popover, keeps it open without double-toggling, binds assets, and toggles closed cleanly", async () => {
    const trigger = page.getByRole("button", { name: "关联画布资产" }).first();
    await trigger.click();

    const heading = page.getByText("关联镜头参考资产");
    await heading.waitFor({ state: "visible", timeout: 5_000 });
    await page.waitForTimeout(200);
    expect(await heading.isVisible()).toBe(true);
    expect(await trigger.getAttribute("aria-expanded")).toBe("true");
    expect(await page.getByTestId("canvas-clicks").textContent()).toBe("0");

    // Clicking a candidate inside the Popover binds the asset while keeping the Popover open
    await page.getByRole("combobox", { name: "绑定角色" }).selectOption("weapon");
    await page.getByRole("button", { name: /林岚定妆照/ }).click();
    expect(await page.getByRole("button", { name: "预览林岚定妆照" }).textContent()).toContain("武");
    await page.getByRole("combobox", { name: "绑定角色" }).selectOption("motion");
    await page.getByRole("button", { name: /转身参考/ }).click();
    expect(await page.getByRole("button", { name: "预览转身参考" }).textContent()).toContain("动");
    expect(await page.getByTestId("binding-count").textContent()).toBe("2");
    expect(await heading.isVisible()).toBe(true);

    // Clicking + 关联 a second time closes the Popover cleanly
    await trigger.click();
    await heading.waitFor({ state: "hidden", timeout: 5_000 });
    expect(await trigger.getAttribute("aria-expanded")).toBe("false");
    expect(await page.getByTestId("canvas-clicks").textContent()).toBe("0");
}, 20_000);

test("clicking script node 更多操作 opens the controlled Dropdown and toggles closed cleanly", async () => {
    const moreButton = page.getByRole("button", { name: "更多操作" });
    await moreButton.click();

    const importItem = page.getByText("导入剧本文件 (.docx/.txt/.md)");
    await importItem.waitFor({ state: "visible", timeout: 5_000 });
    expect(await moreButton.getAttribute("aria-expanded")).toBe("true");

    // Second click must close the controlled Dropdown (not re-force it open)
    await moreButton.click();
    await importItem.waitFor({ state: "hidden", timeout: 5_000 });
    expect(await moreButton.getAttribute("aria-expanded")).toBe("false");
}, 20_000);

test("单段重生成保留多个槽的选择，一键读取本镜当前绑定",async()=>{
    const open=page.getByRole("button",{name:"单段重生成"});
    await open.click();
    const dialog=page.getByRole("dialog");
    await dialog.getByRole("combobox",{name:/参考图 1/}).click();
    await page.locator(".ant-select-item-option-content").getByText("新乙",{exact:true}).click();
    await dialog.getByRole("combobox",{name:/参考图 2/}).click();
    await page.locator(".ant-select-dropdown:visible").getByText("新甲",{exact:true}).click();
    await dialog.getByRole("button",{name:"重生成此段"}).click();
    await page.getByTestId("replay-refs").filter({hasText:"新乙,新甲"}).waitFor();
    await open.click();
    await dialog.getByRole("checkbox",{name:"按分镜表当前绑定全部替换"}).check();
    await dialog.getByRole("button",{name:"重生成此段"}).click();
    await page.getByTestId("replay-refs").filter({hasText:"新甲,新乙"}).waitFor();
},18000);

test("continuity previews the capacity cut and submits manually adjusted boundaries", async () => {
    await page.getByRole("button",{name:"选中第5镜"}).click();
    await page.getByRole("button",{name:"生成连续段"}).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading",{name:"第 1 批 · 4 镜"}).waitFor();
    await dialog.getByRole("heading",{name:"第 2 批 · 1 镜"}).waitFor();
    expect(await dialog.getByRole("combobox").count()).toBe(5);
    expect(await dialog.getByText("满 4 镜",{exact:true}).isVisible()).toBe(true);
    expect(await dialog.getByRole("button",{name:"并入上一批"}).isDisabled()).toBe(true);
    await dialog.getByRole("button",{name:"从这里新起一批"}).nth(1).click();
    await dialog.getByRole("heading",{name:"第 2 批 · 2 镜"}).waitFor();
    await dialog.getByRole("button",{name:"并入上一批"}).first().click();
    await dialog.getByRole("heading",{name:"第 1 批 · 3 镜"}).waitFor();
    await dialog.getByRole("button",{name:"生成整段"}).click();
    const submitted = JSON.parse(await page.getByTestId("continuity-submission").textContent() || "{}");
    expect(submitted.ids).toEqual(["row-1","row-2","row-3","row-4","row-5"]);
    expect(submitted.cuts).toEqual(["row-4","row-5"]);
    expect(submitted.frames[4]).toBe(submitted.frames[0]);
},12000);
