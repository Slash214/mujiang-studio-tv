import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { readAppGlobalsSource } from "./helpers/app-styles";

let browser: Browser;
let server: ReturnType<typeof Bun.serve>;
const version = readFileSync(new URL("../../VERSION", import.meta.url), "utf8").trim();

let proxyMode: "system" | "direct" = "system";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/account-sidebar-harness.tsx"],
        target: "browser",
        define: {
            __APP_VERSION__: JSON.stringify(version),
            "import.meta.env.VITE_APP_VERSION": JSON.stringify(version),
            "import.meta.env.VITE_BUILD_COMMIT": '"test"',
            "import.meta.env.DEV": "false",
            "import.meta.env.PROD": "true",
            "import.meta.env.MODE": '"production"',
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": '"true"',
            "import.meta.env.VITE_CANVAS_BACKEND_URL": '"/api"',
            "process.env.NODE_ENV": '"production"',
        },
        plugins: [{
            name: "source",
            setup(builder) {
                const globalsCssPath = Bun.resolveSync("../src/styles/globals.css", import.meta.dir);
                builder.onResolve({ filter: /\?url$/ }, (args) => ({ path: args.path, namespace: "test-url" }));
                builder.onLoad({ filter: /.*/, namespace: "test-url" }, () => ({ contents: 'export default "";', loader: "js" }));
                builder.onResolve({ filter: /^@\/.*\?raw$/ }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2, -4), import.meta.dir), namespace: "test-raw" }));
                builder.onLoad({ filter: /.*/, namespace: "test-raw" }, async (args) => ({
                    contents: `export default ${JSON.stringify(args.path === globalsCssPath ? readAppGlobalsSource() : await Bun.file(args.path).text())};`,
                    loader: "js",
                }));
                builder.onResolve({ filter: /^@\/components\/model-logo$/ }, () => ({ path: "model-logo", namespace: "test-icons" }));
                builder.onLoad({ filter: /.*/, namespace: "test-icons" }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
                builder.onResolve({ filter: /^@\/lib\/workspace-route-modules$/ }, () => ({ path: "workspace-route-modules", namespace: "test-preload" }));
                builder.onLoad({ filter: /.*/, namespace: "test-preload" }, () => ({ contents: "export function preloadWorkspaceRoute() {}", loader: "js" }));
                builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
            },
        }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    const js = await build.outputs.find((output) => output.path.endsWith(".js"))!.text();
    const css = (await build.outputs.find((output) => output.path.endsWith(".css"))?.text()) || "";
    const ok = (data: unknown) => Response.json({ code: 0, data });
    const savedConfig = {
        ...defaultConfig,
        channels: [createModelChannel({ id: "beeftv", pinned: true, enabled: true, models: ["gpt-6-astra"], modelProfiles: [{ model: "gpt-6-astra", capability: "text", protocol: "chat-completion" }] })],
    };

    server = Bun.serve({
        port: 0,
        async fetch(req) {
            const url = new URL(req.url);
            const path = url.pathname;
            if (path === "/harness.js") return new Response(js, { headers: { "Content-Type": "application/javascript" } });
            if (path === "/harness.css") return new Response(css, { headers: { "Content-Type": "text/css" } });
            if (path.endsWith("/beeftv/connection")) return ok({ state: "disconnected" });
            if (path.includes("model-config")) return ok({ config: savedConfig, revision: 1 });
            if (path === "/api/workspace/network-proxy") {
                if (req.method === "PUT") proxyMode = (await req.json()).mode;
                return ok({ mode: proxyMode, effectiveMode: proxyMode, autoConfigOnly: false });
            }
            if (path.startsWith("/api/")) return ok({ items: [], plugins: [], states: {} });
            return new Response('<html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/harness.css"><div id="root"></div><script type="module" src="/harness.js"></script></html>', {
                headers: { "Content-Type": "text/html" },
            });
        },
    });
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p): p is string => Boolean(p && existsSync(p)));
    browser = await chromium.launch({ executablePath, headless: true });
}, 60000);

afterAll(async () => {
    server?.stop(true);
    await browser?.close();
}, 30000);

test("workspace settings exposes proxy controls, diagnostics and the local changelog", async () => {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    try {
        await page.goto(server.url.toString());
        const general = page.getByRole("region", { name: "通用设置" });
        const proxy = general.getByRole("radiogroup", { name: "网络代理" });
        await Promise.all([
            page.waitForResponse(response => response.url().includes("/network-proxy") && response.request().method() === "PUT"),
            proxy.getByText("不使用代理").click(),
        ]);
        expect(proxyMode).toBe("direct");
        await general.getByRole("button", { name: "查看" }).click();
        const notes = page.getByRole("dialog");
        await notes.getByText("当前版本的更新内容将在发布后提供。").waitFor();
        expect(await notes.getByText(/LL2|合作伙伴/).count()).toBe(0);
        await page.keyboard.press("Escape");
        await general.locator(".account-setting-row").filter({ hasText: "问题诊断" }).getByRole("button").click();
        await page.getByRole("button", { name: "导出诊断包" }).waitFor();
    } finally {
        await page.close();
    }
}, 30000);

test("sidebar provides workspace settings and MCP without an account login", async () => {
    const page = await browser.newPage();
    try {
        await page.goto(new URL("?utility", server.url).toString());
        await page.getByText("幕匠 MCP", { exact: true }).waitFor();
        await page.getByText("通用设置", { exact: true }).waitFor();
        expect(await page.getByRole("button", { name: /登录/ }).count()).toBe(0);
    } finally {
        await page.close();
    }
}, 30000);
