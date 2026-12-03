import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page, type Route } from "playwright";
import { compileAppGlobalsStyles } from "./helpers/app-styles";

let browser: Browser;
let page: Page;
let script: string;
let appStyles: string;
let requests: Array<{ method: string; path: string; query: string; body: unknown }> = [];
const shotDir = process.env.ELEVENLABS_SCREENSHOT_DIR;
// 截图前等 antd 选中过渡结束，免得截到动画中间态。
const shot = async (name: string) => { if (!shotDir) return; await page.waitForTimeout(500); await page.screenshot({ path: `${shotDir}/${name}.png` }); };

/** 1 秒 440Hz 的 WAV，供试听播放。 */
function toneWav() {
    const rate = 8000, samples = rate;
    const buffer = Buffer.alloc(44 + samples * 2);
    buffer.write("RIFF", 0); buffer.writeUInt32LE(36 + samples * 2, 4); buffer.write("WAVEfmt ", 8);
    buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24);
    buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write("data", 36); buffer.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000), 44 + i * 2);
    return buffer;
}
const wav = toneWav();

const voice = (voiceId: string, name: string, labels: Record<string, string>) => ({ voiceId, name, category: "premade", labels, description: `${name} 的描述`, previewUrl: `https://beeftv-voice.test/preview/${voiceId}.wav` });
const boundAsset = (name: string, sampleResourceId: string) => ({
    asset: {
        id: "asset-ajin", title: "阿烬", mediaType: "character", category: "character", status: "active", versionCount: 2, usages: [], position: 0, updatedAt: "2026-12-02T09:00:00.000Z",
        character: {
            versionId: "v2", version: 2, definition: {}, representations: [], visualStatus: "missing", voiceStatus: "ready",
            voice: { instructions: "", profile: { id: "profile-1", name, provider: "mujiang-elevenlabs", voiceKey: "AbCdEfGhIjKlMnOpQrSt", language: "普通话", timbre: "", sampleResourceId, compatibleModels: [], status: "active" } },
        },
    },
});

async function fakeBackend(route: Route) {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const raw = route.request().postData();
    const body = raw ? JSON.parse(raw) : undefined;
    const path = url.pathname.replace(/^\/api/, "");
    requests.push({ method, path, query: url.search, body });
    const ok = (data: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ code: 0, data, msg: "", reason: "" }) });
    if (path.startsWith("/resources/")) return route.fulfill({ contentType: "audio/wav", body: wav });
    if (path === "/voice-profiles/elevenlabs/account-voices") {
        if (url.searchParams.get("pageToken") === "page-2") return ok({ voices: [voice("Ccccccccccccccccccc3", "Clyde", { gender: "男", age: "中年" })] });
        const all = [voice("Aaaaaaaaaaaaaaaaaaa1", "Rachel", { gender: "女", accent: "美式" }), voice("Bbbbbbbbbbbbbbbbbbb2", "Adam", { gender: "男", age: "青年" })];
        const search = url.searchParams.get("search");
        return search ? ok({ voices: all.filter(item => item.name.includes(search)) }) : ok({ voices: all, nextPageToken: "page-2" });
    }
    if (path === "/voice-profiles/elevenlabs/design") return ok([1, 2, 3].map(n => ({ generatedVoiceId: `gen-${n}`, resourceId: `res-preview-${n}`, durationMs: 3200 + n * 100 })));
    if (path === "/voice-profiles/elevenlabs/design/save") return ok({ profile: { id: "profile-1" }, character: boundAsset(body.name, body.sampleResourceId) });
    if (path === "/voice-profiles/elevenlabs") return ok({ profile: { id: "profile-1", name: body.name } });
    if (path === "/projects/project-1/characters/asset-ajin/voice") return ok(boundAsset("Rachel", "res-rachel"));
    return route.fulfill({ status: 404, body: "not found" });
}

const harnessHtml = "<div id=\"root\"></div><script type=\"module\">import { mountElevenLabsVoiceHarness } from \"/app.js\"; mountElevenLabsVoiceHarness(document.getElementById(\"root\"));</script>";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/elevenlabs-voice-harness.tsx"],
        target: "browser", format: "esm",
        define: {
            "import.meta.env.DEV": "false", "import.meta.env.PROD": "true", "import.meta.env.MODE": "\"production\"",
            "import.meta.env.VITE_CANVAS_LOCAL_MODE": "\"true\"", "import.meta.env.VITE_CANVAS_BACKEND_URL": "\"/api\"", "process.env.NODE_ENV": "\"production\"",
        },
        plugins: [{ name: "alias", setup(builder) {
            builder.onLoad({ filter: /src\/components\/model-logo\.tsx$/ }, () => ({ contents: "export function ModelLogo() { return null; }", loader: "js" }));
            builder.onLoad({ filter: /\.(css|svg|png|jpe?g|gif|webp|woff2?)$/ }, () => ({ contents: "export default ''", loader: "js" }));
            builder.onResolve({ filter: /^@\// }, (args) => ({ path: Bun.resolveSync("../src/" + args.path.slice(2), import.meta.dir) }));
        } }],
    });
    if (!build.success) throw new Error(build.logs.join("\n"));
    script = await build.outputs[0].text();
    appStyles = await compileAppGlobalsStyles();
    const executablePath = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((path): path is string => Boolean(path && existsSync(path)));
    browser = await chromium.launch({ headless: true, executablePath, args: ["--autoplay-policy=no-user-gesture-required"] });
    page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    page.on("pageerror", (error) => console.error(error.message));
    await page.route("https://beeftv-voice.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.startsWith("/api/")) return fakeBackend(route);
        if (path.startsWith("/preview/")) return route.fulfill({ contentType: "audio/wav", body: wav });
        return route.fulfill(path === "/app.js" ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: harnessHtml });
    });
}, 60_000);

afterAll(async () => { await browser?.close(); });
beforeEach(() => { requests = []; });

test("v4 音频节点留空沿用音色，显式零值和清空可区分", async () => {
    await page.goto("https://beeftv-voice.test/?speech");
    const field = page.getByLabel("稳定度");
    await field.waitFor();
    expect(await field.inputValue()).toBe("");
    expect(await page.getByLabel("相似度").isVisible()).toBe(true);
    expect(await page.getByLabel("语速").count()).toBe(0);
    await field.fill("0");
    expect(await page.locator("output").textContent()).toBe('{"stability":0}');
    await field.fill("");
    expect(await page.locator("output").textContent()).toBe("{}");
    const bitrate = page.getByLabel("MP3 码率");
    await bitrate.selectOption("mp3_44100_128");
    expect(await page.locator("output").textContent()).toBe('{"outputFormat":"mp3_44100_128"}');
    await bitrate.selectOption("");
    expect(await page.locator("output").textContent()).toBe("{}");
});

async function openElevenLabs() {
    await page.goto("https://beeftv-voice.test/", { waitUntil: "domcontentloaded" });
    await page.addStyleTag({ content: appStyles });
    await page.getByText("声音未绑定").waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: "选择", exact: true }).click();
    await page.getByRole("button", { name: "ElevenLabs 音色" }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "ElevenLabs 音色 · 阿烬" });
    await dialog.waitFor({ timeout: 5000 });
    return dialog;
}

function waitUntil(predicate: () => boolean) {
    return new Promise<void>((resolve, reject) => {
        const started = Date.now();
        const tick = () => (predicate() ? resolve() : Date.now() - started > 5000 ? reject(new Error("timeout")) : setTimeout(tick, 50));
        tick();
    });
}

test("从账号选：搜索、翻页、试听，绑定后角色卡显示音色名并可再次试听", async () => {
    const dialog = await openElevenLabs();
    await dialog.getByText("Rachel").waitFor({ timeout: 5000 });
    await dialog.getByRole("button", { name: "加载更多" }).click();
    await dialog.getByText("Clyde").waitFor({ timeout: 5000 });
    expect(requests.filter(r => r.path.endsWith("/account-voices")).map(r => r.query)).toEqual(["", "?pageToken=page-2"]);

    await dialog.getByRole("button", { name: "试听：Adam" }).click();
    await dialog.getByRole("button", { name: "停止试听：Adam" }).waitFor({ timeout: 5000 });
    await shot("1-account-list-preview");

    await dialog.getByLabel("搜索 ElevenLabs 音色").fill("Rachel");
    await waitUntil(() => requests.some(r => r.query === "?search=Rachel"));
    await dialog.getByText("Adam").waitFor({ state: "detached", timeout: 5000 });
    await dialog.getByRole("radio", { name: "Rachel" }).check();
    await dialog.getByRole("button", { name: "绑定给这个角色" }).click();

    await page.getByText("声音已绑定 · Rachel").waitFor({ timeout: 5000 });
    expect(requests.find(r => r.method === "POST" && r.path === "/voice-profiles/elevenlabs")?.body).toMatchObject({ voiceId: "Aaaaaaaaaaaaaaaaaaa1", name: "Rachel", language: "普通话" });
    expect(requests.find(r => r.method === "PUT")?.body).toEqual({ voiceProfileId: "profile-1" });
    await page.getByRole("button", { name: "试听：Rachel" }).waitFor({ timeout: 5000 });
    expect(requests.some(r => r.path.includes("/design"))).toBe(false);
}, 30_000);

test("按描述设计：确认后才调用付费接口，出 3 版逐个试听，选一版保存并绑定", async () => {
    const dialog = await openElevenLabs();
    await dialog.getByRole("tab", { name: "按描述设计" }).click();
    expect(await dialog.getByLabel("声音描述").inputValue()).toContain("年龄感：十七八岁少年；音色：干净、略沙哑；语言与口音：普通话");
    expect(await dialog.getByLabel("试听台词").inputValue()).toBe("我来拉风箱！");

    // 取消确认不会调用付费接口。
    await dialog.getByRole("button", { name: "生成试听" }).click();
    const confirm = page.getByRole("dialog").filter({ hasText: "生成 ElevenLabs 试听？" });
    await confirm.getByText(/消耗账号额度/).waitFor({ timeout: 5000 });
    await confirm.getByRole("button", { name: /^取\s*消$/ }).click();
    await confirm.waitFor({ state: "hidden", timeout: 5000 });
    expect(requests.some(r => r.path.endsWith("/design"))).toBe(false);

    await dialog.getByRole("button", { name: "生成试听" }).click();
    await page.getByRole("dialog").filter({ hasText: "生成 ElevenLabs 试听？" }).getByRole("button", { name: "确认生成" }).click();
    await dialog.getByText("第 3 版").waitFor({ timeout: 5000 });
    expect(requests.filter(r => r.path.endsWith("/design")).map(r => r.body)).toEqual([{ description: expect.stringContaining("阿烬的声音"), previewText: "我来拉风箱！", modelId: "eleven_ttv_v3", confirmed: true }]);

    for (const n of [1, 2, 3]) {
        await dialog.getByRole("button", { name: `试听：第 ${n} 版` }).click();
        await dialog.getByRole("button", { name: `停止试听：第 ${n} 版` }).waitFor({ timeout: 5000 });
    }
    await dialog.getByRole("radio", { name: "第 2 版" }).check();
    expect(await dialog.getByRole("radio", { name: "第 2 版" }).isChecked()).toBe(true);
    expect(await dialog.getByRole("radio", { name: "第 1 版" }).isChecked()).toBe(false);
    await dialog.getByLabel("音色名", { exact: true }).fill("阿烬·少年");
    await shot("2-design-three-previews");
    await dialog.getByRole("button", { name: "保存并绑定" }).click();

    await page.getByText("声音已绑定 · 阿烬·少年").waitFor({ timeout: 5000 });
    expect(requests.find(r => r.path.endsWith("/design/save"))?.body).toEqual({
        projectId: "project-1", characterAssetId: "asset-ajin", generatedVoiceId: "gen-2", name: "阿烬·少年",
        description: expect.stringContaining("阿烬的声音"), sampleResourceId: "res-preview-2",
    });
    expect(requests.filter(r => r.path.endsWith("/design")).length).toBe(1);
    // 后端保存时已在同一事务里绑定并返回角色，前端不再补发绑定请求。
    expect(requests.some(r => r.method === "PUT")).toBe(false);
    await page.getByRole("button", { name: "试听：阿烬·少年" }).click();
    await page.getByRole("button", { name: "停止试听：阿烬·少年" }).waitFor({ timeout: 5000 });
    await shot("3-card-bound");
}, 30_000);

test("a bound character image opens its existing ElevenLabs picker from the canvas menu", async () => {
    await page.goto("https://beeftv-voice.test/?plain");
    await page.getByRole("button", { name:"复制图片" }).waitFor();
    expect(await page.getByRole("button", { name:"角色声音" }).count()).toBe(0);
    await page.goto("https://beeftv-voice.test/?bound");
    await page.getByRole("button", { name:"角色声音" }).click();
    await page.getByRole("button", { name:"ElevenLabs 音色" }).click();
    await page.getByRole("dialog").filter({hasText:"ElevenLabs 音色 · 阿烬"}).waitFor();
    expect(requests.some(r => r.method !== "GET")).toBe(false);
}, 15000);
