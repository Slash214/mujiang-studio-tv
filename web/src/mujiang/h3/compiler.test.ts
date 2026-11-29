import assert from "node:assert/strict";
import { test } from "node:test";
import { compileH3Shot, nextH3Retry, selectH3Mode } from "./compiler";
import { serializeH3Prompt } from "../../../../plugins/mujiang-comfyui/lib/h3-prompt.mjs";

const row = { durationSeconds: 3, camera: "固定", shotSize: "近景", plotDescription: "她抬头。", audioEffects: "脚步声", dialogue: "", continuityOut: "望向门口" };
const references = [{ kind: "Subject", description: "人物立绘" }, { kind: "Audio", description: "人物音色" }] as const;

test("绑定首帧优先于多参考，未接入的终点模式明确降级", () => {
    for (const ending of [{ lastFrame: "end" }, { preciseEnding: true }]) {
        const result = compileH3Shot({ ...row, imageNodeId: "start" }, { hasMainCharacter: true, references, ...ending });
        assert.equal(result.generation.mode, "I2VA");
        assert.equal(result.generation.requested_mode, "FL2VA");
        assert.equal(result.generation.workflow_id, "IV2-图生视频");
        assert.match(result.generation.mode_reason, /FL2V 未接入/);
        assert.match(result.prompt, /^For the target video, at 0\.00 seconds.*fully referenced\.\n\nintegrated_multimodal_description:/);
    }
    assert.equal(selectH3Mode({ hasMainCharacter: true, firstFrame: "start", references }).requested, "I2VA");
});

test("空镜可文生，主角及终点镜缺锚点时不能静默文生", () => {
    assert.equal(compileH3Shot(row, { hasMainCharacter: false }).generation.mode, "T2VA");
    assert.throws(() => selectH3Mode({ hasMainCharacter: true, firstFrame: " " }), /主角镜/);
    assert.throws(() => selectH3Mode({ hasMainCharacter: false, lastFrame: "end" }), /补首帧/);
});

test("参考模式保留内部三字段，序列化为六段，引用按类型编号", () => {
    const result = compileH3Shot(row, { hasMainCharacter: true, references: [...references, ...references] });
    assert.equal(result.generation.workflow_id, "fasth3-omni-r2v-8step");
    assert.equal(Object.keys(result.fields).length, 3);
    assert.deepEqual(result.prompt.match(/^\w+(?=:$)/gm), ["subject_definitions", "summary", "retention_analysis", "detailed_description", "overall_soundscape", "non_diegetic_music"]);
    assert.match(result.prompt, /<Audio 2> reference/);
    assert.match(result.prompt, /<Subject 2> fully_preserved/);
    assert.throws(() => compileH3Shot(row, { hasMainCharacter: true, references: [{ kind: "Audio", description: "" }] }));
});

test("说话人按首次出现编号，逐字台词与旁白闭嘴约束分开", () => {
    const speech = [{ speaker: "甲", text: "走吧。" }, { speaker: "乙", text: "等等。", voiceover: true }, { speaker: "甲", text: "好。" }];
    const result = compileH3Shot(row, { hasMainCharacter: true, firstFrame: "start", speech, continuityIn: "低头", music: "钢琴" });
    assert.deepEqual(result.story, { continuity_in: "低头", continuity_out: "望向门口" });
    assert.match(result.prompt, /甲 \(S1\) says, <d>\[Chinese\] 走吧。<\/d>/);
    assert.match(result.prompt, /乙 \(S2\).*等等。<\/d> All on-screen characters keep their lips completely closed/);
    assert.match(result.prompt, /甲 \(S1\) says, <d>\[Chinese\] 好。<\/d>/);
    assert.equal(result.fields.non_diegetic_music, "钢琴");
    assert.throws(() => compileH3Shot({ ...row, dialogue: "甲：走吧。" }, { hasMainCharacter: false }), /绑定/);
});

test("首尾及尾帧提示首句按单镜有效时长格式化", () => {
    const { fields } = compileH3Shot(row, { hasMainCharacter: false });
    assert.equal(fields.non_diegetic_music, "N/A");
    for (const mode of ["FL2VA", "L2VA"] as const) {
        assert.match(serializeH3Prompt(mode, fields, 2.5, [], ""), /^How the reference pictures align.*2\.50-second mark.*\n\nintegrated_multimodal_description:/);
    }
    assert.throws(() => serializeH3Prompt("I2VA", fields, NaN, [], ""));
});

test("按累计尝试次数熔断，重点镜用完降级阶梯后保持简化动作", () => {
    assert.deepEqual([1, 2, 3].map(n => nextH3Retry(n)), ["strengthen_anchors", "split_shot", null]);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => nextH3Retry(n, true)), ["strengthen_anchors", "split_shot", "simplify_motion", "simplify_motion", null, null]);
    for (const n of [0, -1, 1.5, Infinity]) assert.throws(() => nextH3Retry(n), RangeError);
});
