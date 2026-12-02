import test from "node:test";
import assert from "node:assert/strict";
import {guardDirectorText, samplingTimecodes} from "../lib/director-sampling-prompt.mjs";
import {readFileSync} from "node:fs";
import {prepareDirectorSequence} from "../lib/director-sequence.mjs";
import {compileBox, planContinuity} from "../lib/continuity.mjs";

test("burn-in guard surrounds detailed action and marks each line as audio, exactly once", () => {
  const input = "detailed_description: A plain room\n<d>[Chinese] 白纸。</d>\n<d>[Chinese] At 00:01.000</d>\noverall_soundscape: wind";
  const result = guardDirectorText(input);
  assert.equal(result.split("\n")[1].startsWith("No subtitles, captions"), true);
  assert.match(result.split("\n").at(-1), /^No subtitles, captions/);
  assert.equal(result.match(/<d>[^<]+<\/d> \(spoken aloud only/g).length, 2);
  assert.equal(guardDirectorText(result), result);
});

test("final Director graph limits empirical lead to inherited explicitly authored hard cuts", async () => {
  const template = JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json", import.meta.url)));
  const info = Object.fromEntries([...Object.values(template).map(n => n.class_type), "ImageScale"].map(type=>[type,{}]));
  const prompt = [
    "[Shot 1] At 00:00.000, the camera cuts to the forge.",
    "[Shot 2] At 00:07.000, the camera cuts to the window.",
    "[Shot 3] At 00:11.000, the camera cuts back to the forge.",
    "At 00:01.000, the actor waves.",
    "<d>[Shot 2] At 00:07.000, the camera cuts to ...</d>",
  ].join("\n");
  const shapes = ["continuous","continuous","time_jump","reset"];
  const shots = shapes.map((transition,i)=>({id:String(i),transition,frames:345,prompt,referenceNodeIds:["forge"]}));
  const plan = {version:2,fps:24,rootSeed:20261202,shots};
  const graphWith = async settings => {
    const request={images:[{id:"forge"}],providerOptions:{"mujiang-comfyui":{timeline:plan,...settings}}};
    const {graph}=await prepareDirectorSequence(request,info,async()=>({annotated:"forge.png"}));
    const timeline=JSON.parse(graph["12"].inputs.timeline_data);
    assert.deepEqual(timeline.batchWorkspaces.mixed.segments,timeline.segments);
    return timeline.segments.map(s=>s.prompt);
  };
  const [first,continuing,jump,reset] = await graphWith({});
  for (const unchanged of [first,jump,reset]) assert.ok(unchanged.includes(prompt.split("\n")[1]));
  assert.match(continuing,/\[Shot 1\] At 00:00\.000/);
  assert.match(continuing,/\[Shot 2\] At 00:08\.417/);
  assert.match(continuing,/\[Shot 3\] At 00:12\.417/);
  assert.match(continuing,/At 00:01\.917, the actor waves/);
  assert.match(continuing,/<d>\[Shot 2\] At 00:07\.000/);
  const zero=(await graphWith({directorCutLeadFrames:0}))[1];
  assert.match(zero,/\[Shot 2\] At 00:07\.917/);
  assert.match(zero,/\[Shot 3\] At 00:11\.917/);
  assert.ok(shots.every(s=>s.prompt===prompt));
});

test("late cuts stay ordered inside the exported sample; custom lead uses the caller's fps", () => {
  const cue=(id,time)=>"[Shot "+id+"] At "+time+", the camera cuts to another angle.";
  const prompt=[cue(2,"00:00.800"),cue(3,"00:00.900")].join("\n");
  assert.equal(samplingTimecodes(prompt,10,30,{visibleFrames:30,cutLeadFrames:12}),
    [cue(2,"00:01.216"),cue(3,"00:01.266")].join("\n"));
  assert.throws(()=>samplingTimecodes(prompt,10,30,{visibleFrames:30,cutLeadFrames:-1}),/非负整数/);
});

test("H3C clock correction occurs once on saved recipes, never inside speech", () => {
  const prompt = "[Shot 2] At 00:59.500, the camera cuts to a clock set at 09:30.000. <d>At 00:01.000</d>";
  const shots = [0, 39].map((contextFrames, i) => ({id:String(i), contextFrames, frames:141-contextFrames, prompt}));
  const plan = planContinuity({version:1, fps:24, rootSeed:9, shots});
  for (const renderBox of [0,1,1]) {
    const graph = compileBox(plan, "sequence", [], renderBox);
    const {boxes} = JSON.parse(graph["100"].inputs.timeline);
    assert.equal(boxes[0].prompt, prompt);
    assert.equal(boxes[1].prompt, prompt.replace("00:59.500", "01:01.125"));
  }
  assert.equal(plan.shots[1].prompt, prompt);
  assert.equal(samplingTimecodes(prompt,22,24),prompt.replace("00:59.500","01:00.417"));
});
