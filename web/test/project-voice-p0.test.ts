import { expect, test } from "bun:test";

import { audioVoiceTaskFields, defaultElevenLabsSpeechModel, directVoicePatch, projectElevenLabsVoiceOptions, resolveDirectVoice } from "../src/lib/elevenlabs-direct-voice";
import { canvasWorkspaceDisplayTitle } from "../src/lib/canvas/canvas-workspace-project";
import { nextCanvasCreateIntent } from "../src/services/api/canvas-project-link";
import { beefTVCapabilityItems } from "../src/pages/home/home-data";
import { createModelChannel, defaultConfig } from "../src/stores/use-config-store";
import type { ProjectAsset } from "../src/services/api/projects";

const v4 = "mujiang-elevenlabs::eleven_v4";
const noCharacter = { characterReferences: [], resolvedCharacterVoices: [] };

test("首页的新建入口都进入「全部项目」页的新建弹窗（同一条 canvas.create 流程）", () => {
    const creationEntries = beefTVCapabilityItems.filter((item) => item.id !== "projects");
    expect(creationEntries.length).toBeGreaterThan(0);
    for (const item of creationEntries) expect(new URL(item.to, "https://x").searchParams.get("mode")).toBe("new");
});

test("新建意图：名称与画幅不变就是同一次重试，变了才开新意图", () => {
    const first = nextCanvasCreateIntent(null, { title: "烬雪", aspectRatio: "9:16" });
    expect(nextCanvasCreateIntent(first, { title: "烬雪", aspectRatio: "9:16" })).toBe(first);
    const changed = nextCanvasCreateIntent(first, { title: "烬雪", aspectRatio: "16:9" });
    expect(changed.opId).not.toBe(first.opId);
    expect(changed.params.canvasId).not.toBe(first.params.canvasId);
});

test("画布标题：有名称用名称，占位名时用所属项目名，都没有才显示「未命名工作区」", () => {
    expect(canvasWorkspaceDisplayTitle("雪夜追凶", "项目名")).toBe("雪夜追凶");
    expect(canvasWorkspaceDisplayTitle("未命名项目", "测试·配音通路")).toBe("测试·配音通路");
    expect(canvasWorkspaceDisplayTitle("", undefined)).toBe("未命名工作区");
});

test("提交字段：项目音色只带 voiceProfileId，账号音色只带 voiceId，节点语言写入 language_code", () => {
    const profile = audioVoiceTaskFields(v4, { voiceProfileId: "profile-lujin", voiceName: "陆烬的声音", voiceLanguage: "yue" }, noCharacter);
    expect(profile).toMatchObject({ voiceProfileId: "profile-lujin", voiceLanguage: "yue" });
    expect("voiceId" in profile).toBe(false);
    expect(profile.providerOptions?.["mujiang-elevenlabs"]).toMatchObject({ language_code: "yue" });

    const account = audioVoiceTaskFields(v4, { voiceId: "AccountVoiceAdam0002", voiceLanguage: "zh" }, noCharacter);
    expect(account).toMatchObject({ voiceId: "AccountVoiceAdam0002" });
    expect("voiceProfileId" in account).toBe(false);
    expect(account.providerOptions?.["mujiang-elevenlabs"]).toMatchObject({ language_code: "zh" });
});

test("提交字段：连了角色卡时以角色卡为准，节点直接音色不随任务提交", () => {
    const fields = audioVoiceTaskFields(v4, { voiceId: "AccountVoiceAdam0002" }, {
        characterReferences: [{}],
        resolvedCharacterVoices: [{ voiceKey: "LuJinVoiceKey00000001", language: "普通话" }],
    });
    expect(fields.resolvedCharacterVoiceKey).toBe("LuJinVoiceKey00000001");
    expect("voiceId" in fields).toBe(false);
    expect(fields.providerOptions?.["mujiang-elevenlabs"]).toMatchObject({ language_code: "zh" });
    // 其他模型不读 ElevenLabs 直接音色。
    expect(resolveDirectVoice("openai::gpt-4o-mini-tts", { voiceId: "AccountVoiceAdam0002" }, 0)).toBeUndefined();
});

test("音色选项：项目音色按档案去重并带角色名；换选时档案与 Voice ID 互斥", () => {
    const asset = (id: string, title: string, profileId: string): ProjectAsset => ({
        id, title, mediaType: "character", category: "character", status: "active", versionCount: 1, usages: [], position: 0, updatedAt: "",
        character: { versionId: "v", version: 1, definition: {}, representations: [], visualStatus: "missing", voiceStatus: "ready",
            voice: { instructions: "", profile: { id: profileId, name: "陆烬的声音", provider: "mujiang-elevenlabs", voiceKey: "k", language: "zh", timbre: "", compatibleModels: [], status: "active" } } },
    });
    const options = projectElevenLabsVoiceOptions([asset("a1", "陆烬", "p1"), asset("a2", "陆烬（少年）", "p1")]);
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ voiceProfileId: "p1", detail: "陆烬、陆烬（少年）" });
    expect(directVoicePatch(options[0])).toEqual({ voiceProfileId: "p1", voiceId: undefined, voiceName: "陆烬的声音" });
    expect(directVoicePatch({ key: "account:x", source: "account", name: "Adam", voiceId: "x" })).toEqual({ voiceProfileId: undefined, voiceId: "x", voiceName: "Adam" });
});

test("默认模型：按模型目录首选 eleven_v4", () => {
    const channel = createModelChannel({ id: "mujiang-elevenlabs", models: ["eleven_v3", "eleven_v4"], modelProfiles: [{ model: "eleven_v3", capability: "audio" }, { model: "eleven_v4", capability: "audio" }] });
    expect(defaultElevenLabsSpeechModel({ ...defaultConfig, channels: [channel] })).toBe(v4);
});
