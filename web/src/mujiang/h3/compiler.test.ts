import assert from "node:assert/strict";
import { test } from "node:test";
import { compileH3Shot, nextH3Retry, selectH3Mode } from "./compiler";
import { CanvasNodeType } from "@/types/canvas";
import { h3Duration, serializeH3Prompt, type H3Reference } from "./prompt";

const row = { durationSeconds: 3, camera: "固定", shotSize: "近景", plotDescription: "她抬头。", audioEffects: "脚步声", dialogue: "", continuityOut: "望向门口" };
const references = [{ kind: "Subject", description: "人物立绘" }, { kind: "Audio", description: "人物音色" }] as const;
const frame = { id: "start", type: CanvasNodeType.Image, metadata: { content: "asset://start.png" } };
const bound = { videoMetadata: { videoStartFrameNodeId: frame.id }, nodes: [frame] };

test("绑定首帧优先于多参考，未接入的终点模式明确降级", () => {
    for (const ending of [{ lastFrame: "end" }, { preciseEnding: true }]) {
        const result = compileH3Shot(row, { hasMainCharacter: true, references: [...references, ...references], ...bound, ...ending });
        assert.equal(result.generation.mode, "I2VA");
        assert.equal(result.generation.requested_mode, "FL2VA");
        assert.equal(result.generation.workflow_id, "IV2-图生视频");
        assert.match(result.generation.mode_reason, /FL2V 未接入/);
        assert.match(result.prompt, /^For the target video, at 0\.00 seconds.*fully referenced\.\n\nintegrated_multimodal_description:/);
    }
    assert.equal(selectH3Mode({ hasMainCharacter: true, ...bound, references }).requested, "I2VA");
});

test("空镜可文生，主角及终点镜缺锚点时不能静默文生", () => {
    assert.match(compileH3Shot(row, { hasMainCharacter: false }).prompt, /^integrated_multimodal_description:\n/);
    for (const nodes of [[], [{ ...frame, id: "other" }], [{ ...frame, type: CanvasNodeType.Text }], [{ ...frame, metadata: { content: " " } }]]) {
        assert.throws(() => compileH3Shot({ ...row, imageNodeId: "start" }, { ...bound, nodes, hasMainCharacter: true }), /主角镜/);
    }
    assert.throws(() => compileH3Shot({ ...row, imageNodeId: "start" }, { nodes: [frame], hasMainCharacter: true }), /主角镜/);
    assert.throws(() => selectH3Mode({ hasMainCharacter: false, lastFrame: "end" }), /补首帧/);
});

test("无首帧时，Picture 为构图参考，单张 Subject 只锚定身份", () => {
    const subject = references[0];
    const picture = { kind: "Picture", description: "构图参考" } as const;
    const compile = (refs: H3Reference[], supported = false) =>
        compileH3Shot(row, { hasMainCharacter: true, references: refs, i2vSupportsSubjects: supported });
    const portrait = compile([subject]);
    assert.equal(portrait.generation.mode, "Ref2VA");
    assert.match(portrait.prompt, /^subject_definitions:\n<Subject 1> 人物立绘/);
    assert.doesNotMatch(portrait.prompt, /0\.00 seconds|fully referenced/);
    assert.equal(compile([picture]).generation.mode, "I2VA");
    assert.equal(compile([picture, picture]).generation.mode, "Ref2VA");
    const mixed = compile([picture, subject]);
    assert.equal(mixed.generation.mode, "I2VA");
    assert.match(mixed.generation.mode_reason, /忽略 Subject/);
    assert.deepEqual(mixed.references, [picture]);
    assert.deepEqual(compile([picture, subject], true).references, [picture, subject]);
});

test("纯音视频参考按 R2V 工作流能力选择或报缺素材", () => {
    const video = { kind: "Video", description: "动作" } as const;
    const audio = references[1];
    for (const refs of [[video], [audio], [video, audio]]) {
        const media = { hasMainCharacter: true, references: refs };
        assert.throws(() => compileH3Shot(row, media), /补首帧或参考图/);
        const result = compileH3Shot(row, { ...media, r2vSupports: { audio: true, video: true } });
        assert.equal(result.generation.mode, "Ref2VA");
        for (const ref of refs) assert.ok(result.prompt.includes(`<${ref.kind} 1> ${ref.description}`));
    }
    assert.throws(() => compileH3Shot(row, { hasMainCharacter: true, references: [video, audio], r2vSupports: { video: true } }), /补首帧或参考图/);
});

test("参考模式保留内部三字段，序列化为六段，引用按类型编号", () => {
    const result = compileH3Shot(row, { hasMainCharacter: true, references: [...references, ...references] });
    assert.equal(result.generation.workflow_id, "fasth3-omni-r2v-8step");
    assert.equal(Object.keys(result.fields).length, 3);
    assert.match(result.prompt, /^subject_definitions:\n/);
    assert.deepEqual(result.prompt.match(/^\w+(?=:$)/gm), ["subject_definitions", "summary", "retention_analysis", "detailed_description", "overall_soundscape", "non_diegetic_music"]);
    assert.match(result.prompt, /<Audio 2> reference/);
    assert.match(result.prompt, /<Subject 2> fully_preserved/);
    assert.throws(() => compileH3Shot(row, { hasMainCharacter: true, references: [{ kind: "Audio", description: "" }] }));
});

test("说话人按首次出现编号，逐字台词与旁白闭嘴约束分开", () => {
    const speech = [{ speaker: "甲", text: "走吧。" }, { speaker: "乙", text: "等等。", voiceover: true }, { speaker: "甲", text: "好。" }];
    const result = compileH3Shot(row, { hasMainCharacter: true, ...bound, speech, continuityIn: "低头", music: "钢琴" });
    assert.deepEqual(result.story, { continuity_in: "低头", continuity_out: "望向门口" });
    assert.match(result.prompt, /甲 \(S1\) says, <d>\[Chinese\] 走吧。<\/d>/);
    assert.match(result.prompt, /乙 \(S2\).*等等。<\/d> All on-screen characters keep their lips completely closed/);
    assert.match(result.prompt, /甲 \(S1\) says, <d>\[Chinese\] 好。<\/d>/);
    assert.equal(result.fields.non_diegetic_music, "钢琴");
    assert.throws(() => compileH3Shot({ ...row, dialogue: "甲：走吧。" }, { hasMainCharacter: false }), /绑定/);
});

test("首尾及尾帧提示首句按单镜有效时长格式化", () => {
    const { fields, duration_sec } = compileH3Shot({ ...row, audioEffects: "脚步声；无开口" }, { hasMainCharacter: false });
    assert.equal(duration_sec, 124 / 24);
    assert.match(fields.integrated_multimodal_description, /5\.17 秒.*画内角色保持闭嘴/);
    assert.equal(fields.overall_soundscape, "脚步声");
    assert.equal(fields.non_diegetic_music, "N/A");
    for (const mode of ["FL2VA", "L2VA"] as const) {
        assert.match(serializeH3Prompt(mode, fields, h3Duration(3), [], ""), /^How the reference pictures align.*5\.17-second mark.*\n\nintegrated_multimodal_description:/);
        assert.match(serializeH3Prompt(mode, fields, h3Duration(5.5), [], ""), /^How the reference pictures align.*5\.88-second mark/);
    }
    assert.throws(() => h3Duration(NaN));
});

test("视觉字段逐项提示正向改写，保留原句并继续编译", () => {
    const result = compileH3Shot({
        ...row, shotSize: "不要全景", camera: "避免摇镜", lightingAndAtmosphere: "没有蓝光", plotDescription: "别转身",
        performanceBlocking: "勿抬手", videoMotionPrompt: "WITHOUT a pan", continuityOut: "not facing left",
    }, { hasMainCharacter: false, continuityIn: "禁止移动" });
    assert.equal(result.warnings.length, 8);
    for (const field of ["shotSize", "camera", "lightingAndAtmosphere", "plotDescription", "performanceBlocking", "videoMotionPrompt", "continuity_in", "continuity_out"]) {
        assert.ok(result.warnings.some(warning => warning.startsWith(field) && warning.includes("正向描述")));
    }
    assert.match(result.prompt, /没有蓝光/);
    for (const cue of ["不动", "no zoom", "don't pan", "don’t pan", "avoid panning"]) {
        assert.equal(compileH3Shot({ ...row, camera: cue }, { hasMainCharacter: false }).warnings.length, 1);
    }
});

test("说话人复用角色卡外观与编号，缺描述仅提醒一次，台词及生成的闭嘴指令不参与视觉扫描", () => {
    const characters = [{ characterName: "金簪", characterDescription: "红衣持烟斗的女子" }, { characterName: "萧然", characterDescription: " " }];
    const speech = [{ speaker: "金簪", text: "不要走。", voiceover: true }, { speaker: "萧然", text: "好。" }, { speaker: "萧然", text: "等等。" }];
    const result = compileH3Shot({ ...row, characters, camera: "notice the doorway", shotSize: "分别取景" }, { hasMainCharacter: true, ...bound, speech });
    assert.match(result.prompt, /红衣持烟斗的女子 金簪 \(S1\) says in an off-screen voiceover: <d>\[Chinese\] 不要走。<\/d>/);
    assert.equal(result.prompt.match(/萧然 \(S2\)/g)?.length, 2);
    assert.deepEqual(result.warnings, ["说话人“萧然”缺少角色卡外观描述，已使用名字标注。"]);
    assert.deepEqual(compileH3Shot({ ...row, audioEffects: "无开口" }, { hasMainCharacter: false }).warnings, []);
});

test("常见描述性词语无提示，同字段的否定动作仍可定位", () => {
    const describe = (plotDescription: string) => compileH3Shot({ ...row, plotDescription }, { hasMainCharacter: false });
    for (const word of ["不远", "不断", "不同", "不久", "不由", "不禁", "不住", "不少", "不过", "别墅"]) {
        assert.deepEqual(describe(word).warnings, []);
    }
    for (const cue of ["没躲", "没抬", "不动", "别停"]) {
        const { warnings } = describe("不远处的别墅门前，" + cue);
        assert.equal(warnings.length, 1);
        assert.ok(warnings[0].includes(cue.startsWith("没") ? cue : cue[0]));
    }
});

test("对白外观取首句且每次标注最多 20 字", () => {
    const speaker = "金簪";
    const speech = [{ speaker, text: "来了。" }, { speaker, text: "坐。" }];
    for (const [description, expected] of [
        ["红衣持烟斗的女子。身后是院墙。", "红衣持烟斗的女子"],
        ["红衣持烟斗的女子".repeat(4), Array.from("红衣持烟斗的女子".repeat(4)).slice(0, 20).join("")],
    ]) {
        const characters = [{ characterName: speaker, characterDescription: description }];
        const { prompt, warnings } = compileH3Shot({ ...row, characters }, { ...bound, hasMainCharacter: true, speech });
        assert.deepEqual(warnings, []);
        assert.equal(prompt.split(expected + " 金簪 (S1)").length - 1, 2);
        assert.ok(!prompt.includes(description));
    }
});

test("按累计尝试次数熔断，重点镜用完降级阶梯后保持简化动作", () => {
    assert.deepEqual([1, 2, 3].map(n => nextH3Retry(n)), ["strengthen_anchors", "split_shot", null]);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(n => nextH3Retry(n, true)), ["strengthen_anchors", "split_shot", "simplify_motion", "simplify_motion", null, null]);
    for (const n of [0, -1, 1.5, Infinity]) assert.throws(() => nextH3Retry(n), RangeError);
});
