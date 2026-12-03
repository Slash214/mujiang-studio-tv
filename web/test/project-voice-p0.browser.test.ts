import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page, type Route } from "playwright";

/**
 * 小白走查 P0 前端行为：新建入口、旧画布关联、配音节点直接选音色与错误按钮、设定集角色档案绑定音色。
 * 真实组件在浏览器里跑，后端用按契约（contract.md）返回的假接口，只断言界面与实际发出的请求。
 */
let browser: Browser;
let page: Page;
let script: string;
let requests: Array<{ method: string; path: string; body: any }> = [];
let scenario: Record<string, number> = {};

const reply = (route: Route, data: unknown) => route.fulfill({ contentType: "application/json", body: JSON.stringify({ code: 0, data, msg: "", reason: "" }) });
const fail = (route: Route, status: number, reason: string, msg: string) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ code: status * 100, data: null, msg, reason }) });

const projectCharacter = (id: string, title: string, profile?: { id: string; name: string }) => ({
    id, title, mediaType: "character", category: "character", status: "active", versionCount: 1, usages: [], position: 0, updatedAt: "2026-12-03T08:00:00.000Z",
    character: {
        versionId: `${id}-v1`, version: 1, definition: {}, representations: [], visualStatus: "missing", voiceStatus: profile ? "ready" : "missing",
        ...(profile ? { voice: { instructions: "", profile: { id: profile.id, name: profile.name, provider: "mujiang-elevenlabs", voiceKey: "LuJinVoiceKey00000001", language: "zh", timbre: "", compatibleModels: [], status: "active" } } } : {}),
    },
});

let bibleCharacters: any[] = [];
let lujinVoice: { id: string; name: string } | undefined;

async function fakeBackend(route: Route) {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const raw = route.request().postData();
    const body = raw ? JSON.parse(raw) : undefined;
    const path = url.pathname.replace(/^\/api/, "");
    requests.push({ method, path, body });
    const count = (key: string) => (scenario[key] = (scenario[key] ?? 0) + 1);

    if (path === "/ops/canvas.create") {
        if (count("create") === 1 && scenario.createFailFirst) return fail(route, 503, "upstream_unavailable", "本地后端暂时不可用");
        return reply(route, { op: "canvas.create", replayed: false, result: { canvasId: body.params.canvasId, projectId: "project-new", title: body.params.title, revision: 1 } });
    }
    if (/^\/canvas-projects\/[^/]+$/.test(path) && method === "GET") {
        if (count("read") === 1 && scenario.readFailFirst) return fail(route, 503, "upstream_unavailable", "画布读取暂时失败");
        const id = decodeURIComponent(path.split("/").pop()!);
        return reply(route, { project: { id, title: "雪夜追凶", projectId: "project-new", workspaceProjectId: id, revision: 1, createdAt: "2026-12-03T08:00:00.000Z", updatedAt: "2026-12-03T08:00:00.000Z", nodes: [], connections: [], chatSessions: [], activeChatId: null } });
    }
    if (path === "/projects" && method === "GET") {
        return reply(route, { projects: [{ project: { id: "project-1", name: "测试·配音通路", status: "active", aspectRatio: "16:9" }, canvasCount: 1, assetCount: 1, unitCount: 0, completedUnitCount: 0 }] });
    }
    if (path === "/ops/canvas.project.attach") {
        const n = count("attach");
        if (n === 1 && scenario.attachConflictFirst) return fail(route, 409, "canvas_revision_conflict", "画布修订号已变化");
        if (n <= 2 && scenario.attachFailTwice) return fail(route, 500, "internal_error", "数据库忙，请稍后重试");
        if (scenario.attachProjectConflict) return fail(route, 409, "canvas_project_conflict", "画布已关联「另一个项目」");
        return reply(route, { op: "canvas.project.attach", replayed: false, result: { canvasId: body.params.canvasId, projectId: body.params.projectId || "project-created", revision: 8 } });
    }
    if (path === "/projects/project-1/assets") {
        const created = bibleCharacters.filter((character) => character.characterAssetId && character.characterAssetId !== "asset-lujin").map((character) => projectCharacter(character.characterAssetId, character.name));
        const lujin = scenario.lujinUnbound && !lujinVoice ? projectCharacter("asset-lujin", "陆烬") : projectCharacter("asset-lujin", "陆烬", lujinVoice ?? { id: "profile-lujin", name: "陆烬的声音" });
        return reply(route, { assets: [lujin, projectCharacter("asset-jianghan", "江寒"), ...created] });
    }
    if (path === "/voice-profiles/elevenlabs/account-voices") {
        const all = [{ voiceId: "AccountVoiceRachel01", name: "Rachel", labels: { gender: "女" } }, { voiceId: "AccountVoiceAdam0002", name: "Adam", labels: { gender: "男" } }];
        const search = url.searchParams.get("search");
        return reply(route, { voices: search ? all.filter((voice) => voice.name.includes(search)) : all });
    }
    if (path === "/canvas-projects/canvas-1/creative-bible" && method === "GET") {
        return reply(route, { bible: { scopeKind: "project", scopeId: "project-1", characters: bibleCharacters, locations: [], revision: scenario.bibleRevision ?? 3 }, digest: "", empty: false });
    }
    if (path === "/canvas-projects/canvas-1/creative-bible" && method === "PUT") {
        // 后端保存时为文字档案建立/复用项目角色卡，并返回稳定的 characterAssetId。
        bibleCharacters = body.characters.map((character: any) => ({ ...character, characterAssetId: character.characterAssetId || (character.name === "陆烬" ? "asset-lujin" : `asset-${character.id}`) }));
        scenario.bibleRevision = (body.expectedRevision ?? 0) + 1;
        return reply(route, { bible: { scopeKind: "project", scopeId: "project-1", characters: bibleCharacters, locations: [], revision: scenario.bibleRevision }, digest: "", empty: false });
    }
    if (path === "/voice-profiles/elevenlabs" && method === "POST") return reply(route, { profile: { id: "profile-rachel", name: body.name } });
    if (path === "/projects/project-1/characters/asset-lujin/voice" && method === "PUT") {
        lujinVoice = { id: body.voiceProfileId, name: "Rachel" };
        return reply(route, { asset: projectCharacter("asset-lujin", "陆烬", lujinVoice), character: projectCharacter("asset-lujin", "陆烬", lujinVoice).character });
    }
    return route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: 404, data: null, msg: `未模拟：${method} ${path}`, reason: "not_found" }) });
}

const harnessHtml = "<div id=\"root\"></div><script type=\"module\">import { mountProjectVoiceHarness } from \"/app.js\"; mountProjectVoiceHarness(document.getElementById(\"root\"));</script>";

beforeAll(async () => {
    const build = await Bun.build({
        entrypoints: [import.meta.dir + "/fixtures/project-voice-p0-harness.tsx"],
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
    await page.route("https://beeftv-p0.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.startsWith("/api/")) return fakeBackend(route);
        return route.fulfill(path === "/app.js" ? { contentType: "text/javascript", body: script } : { contentType: "text/html", body: harnessHtml });
    });
}, 90_000);

afterAll(async () => { await browser?.close(); });
beforeEach(() => { requests = []; scenario = {}; bibleCharacters = []; lujinVoice = undefined; });

/** antd 会在两个汉字的按钮文字间插空格（如「创 建」）。 */
const zh = (text: string) => new RegExp("^" + text.split("").join(String.raw`\s?`) + "$");
/** 弹窗主按钮（创建/关联）。加载态切换会改变按钮可访问名，直接取底部主按钮更稳。 */
const ok = (dialog: ReturnType<Page["getByRole"]>) => dialog.locator(".ant-modal-footer .ant-btn-primary");
const out = async () => JSON.parse((await page.getByTestId("out").textContent()) || "null");
const ops = (op: string) => requests.filter((request) => request.path === `/ops/${op}`);
async function waitFor(check: () => Promise<boolean> | boolean, label: string) {
    const started = Date.now();
    while (!(await check())) {
        if (Date.now() - started > 8000) throw new Error(`超时：${label}`);
        await page.waitForTimeout(50);
    }
}

test("新建入口：保留用户输入的名称，可选 9:16，后端建同名项目后读回画布", async () => {
    await page.goto("https://beeftv-p0.test/?fixture=create");
    const dialog = page.getByRole("dialog", { name: "新建项目" });
    await dialog.waitFor();
    expect(await ok(dialog).isDisabled()).toBe(true);
    await dialog.getByLabel("项目名称").fill("  雪夜追凶  ");
    await dialog.getByText("9:16 竖屏").click();
    await ok(dialog).click();
    await waitFor(async () => Boolean(await out()), "创建完成");

    const [create] = ops("canvas.create");
    expect(create.body.params).toMatchObject({ title: "雪夜追凶", aspectRatio: "9:16" });
    expect(create.body.params.projectId).toBeUndefined();
    expect(create.body.params.canvasId).toBeTruthy();
    expect(await out()).toMatchObject({ canvasId: create.body.params.canvasId, projectId: "project-new", title: "雪夜追凶" });
    // 创建后只从服务端读回这块画布，不另造本地画布。
    expect(requests.some((request) => request.method === "GET" && request.path === `/canvas-projects/${create.body.params.canvasId}`)).toBe(true);
});

test("新建入口：默认 16:9；失败后同名重试复用 opId 与 canvasId，不重复建项目", async () => {
    scenario.createFailFirst = 1;
    await page.goto("https://beeftv-p0.test/?fixture=create");
    const dialog = page.getByRole("dialog", { name: "新建项目" });
    await dialog.getByLabel("项目名称").fill("烬雪");
    await ok(dialog).click();
    await page.getByRole("status").filter({ hasText: "本地后端暂时不可用" }).waitFor();
    expect(await dialog.isVisible()).toBe(true);
    await ok(dialog).click();
    await waitFor(async () => Boolean(await out()), "重试创建完成");

    const [first, second] = ops("canvas.create");
    expect(first.body.params.aspectRatio).toBe("16:9");
    expect(second.body.opId).toBe(first.body.opId);
    expect(second.body.params).toEqual(first.body.params);
});

test("新建入口：已建成功但读回失败时，重试仍复用同一意图，不会再建一个项目", async () => {
    scenario.readFailFirst = 1;
    await page.goto("https://beeftv-p0.test/?fixture=create");
    const dialog = page.getByRole("dialog", { name: "新建项目" });
    await dialog.getByLabel("项目名称").fill("读回失败");
    await ok(dialog).click();
    // 读回失败的原因原样展示（后端文案或「画布已创建，但读取失败」）。
    await page.getByRole("status").filter({ hasText: /画布读取暂时失败|画布已创建，但读取失败/ }).waitFor();
    expect(await out()).toBeNull();
    await ok(dialog).click();
    await waitFor(async () => Boolean(await out()), "重试后完成");
    const [first, second] = ops("canvas.create");
    expect(second.body.opId).toBe(first.body.opId);
    expect(second.body.params.canvasId).toBe(first.body.params.canvasId);
});

test("旧画布关联：版本冲突给出重新加载入口，确认后用新意图关联已有项目", async () => {
    scenario.attachConflictFirst = 1;
    await page.goto("https://beeftv-p0.test/?fixture=attach");
    const dialog = page.getByRole("dialog", { name: "关联到项目" });
    await dialog.getByLabel("选择项目").click();
    await page.getByTitle("测试·配音通路").click();
    await ok(dialog).click();
    const alert = dialog.getByRole("alert").filter({ hasText: "这块画布刚被修改过" });
    await alert.waitFor();
    await alert.getByRole("button", { name: "重新加载画布" }).click();
    await waitFor(async () => (await out()).includes("reload"), "重新加载");

    await ok(dialog).click();
    await waitFor(async () => (await out()).includes("attached:project-1"), "关联成功");
    const [conflict, success] = ops("canvas.project.attach");
    expect(conflict.body.params).toEqual({ canvasId: "canvas-old", expectedRevision: 7, projectId: "project-1" });
    expect(success.body.opId).not.toBe(conflict.body.opId);
    await dialog.waitFor({ state: "hidden" });
});

test("旧画布关联：新建项目沿用画布名；普通失败原样展示原因并复用同一意图重试", async () => {
    scenario.attachFailTwice = 1;
    await page.goto("https://beeftv-p0.test/?fixture=attach");
    const dialog = page.getByRole("dialog", { name: "关联到项目" });
    await dialog.getByText("新建项目").click();
    expect(await dialog.getByLabel("新项目名称").inputValue()).toBe("弑神录：烬雪");
    await ok(dialog).click();
    await dialog.getByRole("alert").filter({ hasText: "数据库忙，请稍后重试" }).waitFor();
    await ok(dialog).click();
    await waitFor(() => ops("canvas.project.attach").length === 2, "第二次关联请求");
    await ok(dialog).click();
    await waitFor(async () => (await out()).includes("attached:project-created"), "关联成功");
    const sent = ops("canvas.project.attach");
    expect(sent[0].body.params).toEqual({ canvasId: "canvas-old", expectedRevision: 7, newProjectName: "弑神录：烬雪" });
    expect(new Set(sent.map((request) => request.body.opId)).size).toBe(1);
});

test("旧画布关联：已关联其他项目时提示冲突，不关闭弹窗", async () => {
    scenario.attachProjectConflict = 1;
    await page.goto("https://beeftv-p0.test/?fixture=attach");
    const dialog = page.getByRole("dialog", { name: "关联到项目" });
    await dialog.getByLabel("选择项目").click();
    await page.getByTitle("测试·配音通路").click();
    await ok(dialog).click();
    await dialog.getByRole("alert").filter({ hasText: "已关联其他项目" }).filter({ hasText: "另一个项目" }).waitFor();
    expect(await out()).toEqual([]);
});

test("配音节点未连角色卡：下拉同时列出项目音色和账号音色，选中后重开、换模型与语言都保持", async () => {
    await page.goto("https://beeftv-p0.test/?fixture=voice&linked=1");
    const missing = page.getByRole("alert").filter({ hasText: "ElevenLabs 配音还没有音色" });
    await missing.waitFor();
    await missing.getByRole("button", { name: "直接选音色" }).click();
    const list = page.locator(".ant-select-dropdown:visible");
    await list.getByText("项目音色").waitFor();
    await list.getByText("账号音色").waitFor();
    await list.getByText("Rachel（女）").waitFor();
    await list.getByText("陆烬的声音（陆烬）").click();
    await waitFor(async () => (await out()).metadata.voiceProfileId === "profile-lujin", "选中项目音色");
    expect((await out()).metadata).toMatchObject({ voiceProfileId: "profile-lujin", voiceName: "陆烬的声音" });
    expect((await out()).metadata.voiceId).toBeUndefined();
    expect(await missing.count()).toBe(0);

    // 改用账号音色：项目档案与 Voice ID 互斥。
    await page.getByLabel("配音音色").click();
    await page.locator(".ant-select-dropdown:visible").getByText("Adam（男）").click();
    await waitFor(async () => (await out()).metadata.voiceId === "AccountVoiceAdam0002", "选中账号音色");
    expect((await out()).metadata.voiceProfileId).toBeUndefined();

    await page.getByLabel("配音语言").click();
    await page.locator(".ant-select-dropdown:visible").getByTitle("粤语").click();
    await waitFor(async () => (await out()).metadata.voiceLanguage === "yue", "语言写入");

    await page.getByRole("button", { name: "重开节点" }).click();
    // 重开后下拉回显保存的音色与语言，与写入节点的字段一致。
    const row = await page.locator(".canvas-audio-voice-row").first().innerText();
    expect(row).toContain("Adam");
    expect(row).toContain("粤语");
    expect((await out()).metadata).toMatchObject({ voiceId: "AccountVoiceAdam0002", voiceName: "Adam", voiceLanguage: "yue" });
});

test("配音节点：不是 ElevenLabs 模型时直接选音色会切到默认 eleven_v4", async () => {
    await page.goto("https://beeftv-p0.test/?fixture=voice&linked=1&model=openai::gpt-4o-mini-tts");
    await page.getByLabel("配音音色").click();
    await page.locator(".ant-select-dropdown:visible").getByText("Rachel（女）").click();
    await waitFor(async () => (await out()).metadata.voiceId === "AccountVoiceRachel01", "选中");
    expect((await out()).metadata.model).toBe("mujiang-elevenlabs::eleven_v4");
});

test("配音节点错误按钮：已关联项目时「添加角色卡」打开项目角色卡，未关联时引导关联项目", async () => {
    await page.goto("https://beeftv-p0.test/?fixture=voice&linked=1");
    await page.getByRole("alert").getByRole("button", { name: "添加角色卡" }).click();
    expect((await out()).actions).toEqual(["characters"]);

    await page.goto("https://beeftv-p0.test/?fixture=voice&linked=0");
    await page.getByRole("alert").getByRole("button", { name: "添加角色卡" }).click();
    expect((await out()).actions).toEqual(["attach"]);
    await page.getByRole("alert").getByRole("button", { name: "直接选音色" }).click();
    await page.locator(".ant-select-dropdown:visible").getByText("Rachel（女）").waitFor();
    // 未关联项目时不去读项目音色。
    expect(requests.some((request) => request.path.startsWith("/projects/"))).toBe(false);
});

test("配音节点连了角色卡：以角色卡为准，不显示直接选音色", async () => {
    await page.goto("https://beeftv-p0.test/?fixture=voice&linked=1&characters=1");
    await page.getByText("音色来自连接的角色卡").waitFor();
    expect(await page.getByLabel("配音音色").count()).toBe(0);
});

test("设定集角色档案：按项目 scopeId 回显角色卡；文字档案先保存拿到角色卡 ID 再绑定音色", async () => {
    bibleCharacters = [{ id: "char-a1", name: "陆烬", referenceAssetId: "ref-portrait", appearance: "黑衣少年" }];
    scenario.lujinUnbound = 1;
    scenario.bibleRevision = 3;
    await page.goto("https://beeftv-p0.test/?fixture=bible");
    await page.getByRole("tab", { name: /角色档案/ }).click();
    await page.getByText("还没有角色卡，绑定音色时会自动建立").waitFor();
    // 新增一个只有文字的档案。
    await page.getByRole("button", { name: "新增角色" }).click();
    await page.getByPlaceholder("角色名（必填）").nth(1).fill("风怜");

    await page.getByRole("button", { name: "绑定音色" }).first().click();
    const picker = page.locator(".ant-modal").filter({ hasText: "ElevenLabs 音色 · 陆烬" });
    await picker.waitFor();
    const save = requests.find((request) => request.method === "PUT" && request.path.endsWith("/creative-bible"));
    expect(save?.body.expectedRevision).toBe(3);
    expect(save?.body.characters.map((character: any) => character.name)).toEqual(["陆烬", "风怜"]);
    // referenceAssetId 不是角色卡 ID：保存前不带 characterAssetId。
    expect(save?.body.characters[0].characterAssetId).toBeUndefined();

    await picker.getByRole("radio", { name: "Rachel" }).check();
    await picker.getByRole("button", { name: "绑定给这个角色" }).click();
    await waitFor(() => requests.some((request) => request.path === "/projects/project-1/characters/asset-lujin/voice"), "绑定到后端返回的角色卡");
    await page.getByText("角色卡：陆烬 · 音色：Rachel").waitFor();
    expect(requests.some((request) => request.path.includes("/characters/ref-portrait") || request.path.includes("/characters/char-a1"))).toBe(false);

    // 重开抽屉：从项目角色数据回显音色。
    await page.getByRole("button", { name: zh("取消") }).click();
    await page.getByRole("button", { name: "打开设定集" }).click();
    await page.getByRole("tab", { name: /角色档案/ }).click();
    await page.getByText("角色卡：陆烬 · 音色：Rachel").waitFor();
    expect(await page.getByText("角色卡：风怜 · 音色：未绑定").count()).toBe(1);
});
