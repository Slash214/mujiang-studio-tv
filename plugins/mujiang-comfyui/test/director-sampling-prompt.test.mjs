import test from "node:test";
import assert from "node:assert/strict";
import {guardDirectorText, samplingTimecodes} from "../lib/director-sampling-prompt.mjs";
import {compileBox, planContinuity} from "../lib/continuity.mjs";

test("burn-in guard surrounds detailed action and marks each line as audio, exactly once", () => {
  const input = "detailed_description: A plain room\n<d>[Chinese] 白纸。</d>\n<d>[Chinese] At 00:01.000</d>\noverall_soundscape: wind";
  const result = guardDirectorText(input);
  assert.equal(result.split("\n")[1].startsWith("No subtitles, captions"), true);
  assert.match(result.split("\n").at(-1), /^No subtitles, captions/);
  assert.equal(result.match(/<d>[^<]+<\/d> \(spoken aloud only/g).length, 2);
  assert.equal(guardDirectorText(result), result);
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
