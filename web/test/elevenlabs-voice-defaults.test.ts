import { elevenLabsSpeechOptions } from "../src/lib/elevenlabs-speech-options";
import { expect, test } from "bun:test";

import { ELEVENLABS_VOICE_SOURCE_LABEL, audioSettingsSummary, audioSpeechProfile, elevenLabsVoiceIssue, normalizeAudioVoiceValue, resolveAudioSpeechSettings } from "../src/lib/audio-generation";
import { defaultVoiceDescription, firstCharacterLine } from "../src/lib/elevenlabs-voice-defaults";
import { projectDialogueSources } from "../src/pages/projects/detail/project-character-voice-modal";
import type { ProjectDetail } from "../src/services/api/projects";

const ajin = { name: "阿烬", aliases: ["小烬"], assetId: "asset-ajin", definition: { voiceLanguage: "普通话，略带北方口音", voiceAge: "十七八岁少年", voiceTimbre: "干净、略沙哑、说话急", personality: "倔强" } };
const elevenLabsModel = "mujiang-elevenlabs::eleven_multilingual_v2";

test("绑定的角色语言与节点显式音色参数一起进入协议选项", () => {
    const saved = {"mujiang-elevenlabs": {stability: 0}, other: {speed: 1}};
    for (const language of ["zh-CN", "普通话，略带北方口音"]) {
        expect(elevenLabsSpeechOptions("mujiang-elevenlabs::eleven_v4",saved,language)).toEqual({...saved,"mujiang-elevenlabs":{stability:0, language_code:"zh"}});
    }
    for (const language of ["粤语", "Cantonese", "yue-HK", "zh-yue"]) {
        expect(elevenLabsSpeechOptions("mujiang-elevenlabs::eleven_v4", saved, language, {stability:0.7})?.["mujiang-elevenlabs"]).toEqual({language_code:"yue", stability:0.7});
    }
    expect(elevenLabsSpeechOptions(elevenLabsModel, saved, "未指定")["mujiang-elevenlabs"].language_code).toBeUndefined();
    expect(elevenLabsSpeechOptions("other::model", saved, "zh")).toBe(saved);
});

test("默认描述用角色定义里的年龄感、音色和语言拼成一段", () => {
    expect(defaultVoiceDescription(ajin)).toBe("阿烬的声音。年龄感：十七八岁少年；音色：干净、略沙哑、说话急；语言与口音：普通话，略带北方口音；性格：倔强。");
    expect(defaultVoiceDescription({ name: "路人" })).toBe("");
});

test("试听台词取剧本里该角色（含别名）的第一句，其次取只登记了这个角色的无标注台词", () => {
    const rows = [
        { dialogue: "铁匠：火候到了没有？", characters: [{ characterName: "铁匠" }] },
        { dialogue: "铁匠：再烧一会儿。\n小烬：「我来拉风箱！」", characters: [] },
        { dialogue: "阿烬：雷兽来了！", characters: [] },
    ];
    expect(firstCharacterLine(rows, ajin)).toBe("我来拉风箱！");
    expect(firstCharacterLine([{ dialogue: "我不怕。", characters: [{ characterAssetId: "asset-ajin" }] }], ajin)).toBe("我不怕。");
    expect(firstCharacterLine([{ dialogue: "我不怕。", characters: [{ characterName: "阿烬" }, { characterName: "铁匠" }] }], ajin)).toBe("");
    expect(firstCharacterLine([], ajin)).toBe("");
});

test("项目镜头按顺序取当前版本台词，并附上镜头引用的角色", () => {
    const detail = {
        shots: [{ id: "s2", position: 2, currentRevisionId: "r2" }, { id: "s1", position: 1, currentRevisionId: "r1" }],
        shotRevisions: [{ id: "r1", dialogue: "我不怕。" }, { id: "r2", dialogue: "阿烬：第二镜" }],
        shotReferences: [{ shotId: "s1", asset: { id: "asset-ajin", title: "阿烬", category: "character" } }, { shotId: "s1", asset: { id: "bg", title: "铁匠铺", category: "environment" } }],
    } as unknown as ProjectDetail;
    const sources = projectDialogueSources(detail);
    expect(sources).toEqual([{ dialogue: "我不怕。", characters: [{ characterAssetId: "asset-ajin", characterName: "阿烬" }] }, { dialogue: "阿烬：第二镜", characters: [] }]);
    expect(firstCharacterLine(sources, ajin)).toBe("我不怕。");
});

test("ElevenLabs 配音模型不显示 OpenAI 音色，也不把角色 Voice ID 改回 alloy", () => {
    const profile = audioSpeechProfile(elevenLabsModel);
    expect(profile).toMatchObject({ kind: "elevenlabs", showVoice: false, voices: [] });
    expect(normalizeAudioVoiceValue("alloy", elevenLabsModel)).toBe("");
    expect(resolveAudioSpeechSettings(elevenLabsModel, { audioVoice: "alloy", audioFormat: "wav" })).toMatchObject({ audioVoice: "", audioFormat: "mp3" });
    expect(audioSettingsSummary({ model: elevenLabsModel, audioVoice: "alloy" })).toBe(`${ELEVENLABS_VOICE_SOURCE_LABEL} · MP3`);
    // 其他模型行为不变。
    expect(normalizeAudioVoiceValue("nova", "openai::gpt-4o-mini-tts")).toBe("nova");
    expect(audioSpeechProfile("eleven_multilingual_v2").kind).toBe("openai");
});

test("ElevenLabs 配音提交前：没连角色也没直接选音色、角色没有 ElevenLabs 音色都给出明确提示", () => {
    expect(elevenLabsVoiceIssue(elevenLabsModel, 0)).toContain("直接选择一个音色");
    expect(elevenLabsVoiceIssue(elevenLabsModel, 0, undefined, true)).toBe("");
    // 连了角色卡时只看角色卡音色，节点上的直接音色不能顶替。
    expect(elevenLabsVoiceIssue(elevenLabsModel, 1, "", true)).toContain("还没有绑定 ElevenLabs 音色");
    expect(elevenLabsVoiceIssue(elevenLabsModel, 1, "sample:res-1")).toContain("还没有绑定 ElevenLabs 音色");
    expect(elevenLabsVoiceIssue(elevenLabsModel, 1, "")).toContain("还没有绑定 ElevenLabs 音色");
    expect(elevenLabsVoiceIssue(elevenLabsModel, 1, "AbCdEfGhIjKlMnOpQrSt")).toBe("");
    expect(elevenLabsVoiceIssue("openai::gpt-4o-mini-tts", 0)).toBe("");
});
