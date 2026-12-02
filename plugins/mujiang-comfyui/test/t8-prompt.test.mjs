import assert from "node:assert/strict";
import test from "node:test";
import {compileT8Prompt, compileTranslatedT8Prompt, parseDirectorReply, t8ActionWarning} from "../lib/t8-prompt.mjs";
import {compileBox, planContinuity} from "../lib/continuity.mjs";
import {prepareAllround} from "../lib/allround.mjs";
import {readFileSync} from "node:fs";

const subjects = [
  {nodeId:"character",name:"小满",role:"character",retention:"short hair, green uniform"},
  {nodeId:"visitor",name:"阿哲",role:"character",retention:"yellow raincoat"},
  {nodeId:"shop",name:"checkout",role:"environment"},
];
const row = {durationSeconds:15,plotDescription:"A visitor arrives.",videoMotionPrompt:"阿哲抬手。中景切换近景特写。",dialogue:"阿哲（轻声）：“小满，醒醒。”",audioEffects:"rain on the window"};
const input = {row,subjects,style:"Modern documentary photography",aspectRatio:"16:9"};

test("H3 section and actor order match bound pictures; dialogue and speaker survive translation",async()=>{
  const calls=[];
  const translate=async text=>{calls.push(text); return text==="轻声" ? "quietly" : "He raises his hand; the camera slowly approaches.";};
  const {prompt,warning}=await compileTranslatedT8Prompt({...input,continuing:true},translate);
  const sections = [...prompt.matchAll(/^(\w+):/gm)].map(m=>m[1]);
  assert.deepEqual(sections,["subject_definitions","summary","retention_analysis","detailed_description","overall_soundscape","non_diegetic_music"]);
  assert.match(prompt,/^Continuing directly from the previous moment\./);
  assert.match(prompt,/<Subject 2> is 阿哲 in <Picture 2>/);
  assert.match(prompt,/<Subject 2> \(S2\), on-screen, quietly, says: <d>\[Chinese\] 小满，醒醒。<\/d>/);
  assert.match(prompt,/Only <Subject 2> speaks, one line\. No other voices\./);
  assert.match(prompt,/yellow raincoat/);
  assert.match(prompt,/One smooth continuous take with no cuts/);
  assert.match(prompt,/Modern documentary photography/);
  assert.ok(calls.some(t=>t.includes("平滑移向")));
  assert.ok(!calls.some(t=>t.includes("切换") || t.includes("醒醒")));
  assert.ok(warning);
});

test("silence and usable action density are independent of dialogue and overrides",async()=>{
  assert.equal(t8ActionWarning({durationSeconds:9,timeBeats:"turn; pause; nod"}),"");
  assert.match(t8ActionWarning({durationSeconds:15,timeBeats:"turn"}),/3 秒/);
  const a=compileT8Prompt({...input,row:{...row,dialogue:"（无对白）"},openingFrame:true}).prompt;
  assert.match(a,/<Picture 1> anchors the opening composition/);
  assert.match(a,/<Subject 1> is 小满 in <Picture 2>/);
  assert.match(a,/No voices, no dialogue, no whispering, no humming, no singing\./);
  assert.ok(!a.includes("<d>"));
  const override="Custom wording.\nRetain this edit.";
  const once=await compileTranslatedT8Prompt({...input,continuing:true,override},()=>assert.fail());
  assert.equal(once.prompt,"Continuing directly from the previous moment.\n"+override);
  assert.equal(compileT8Prompt({...input,continuing:true,override:once.prompt}).prompt,once.prompt);
});

test("H3C uses per-shot picture order even where its physical slots are reversed",()=>{
  const ids=["shop","visitor","character"];
  const prompts=[compileT8Prompt(input).prompt,compileT8Prompt({...input,continuing:true}).prompt];
  const timeline={version:1,fps:24,rootSeed:33,imageSlotNodeIds:ids,shots:prompts.map((prompt,i)=>({
    id:"shot"+i,prompt,frames:i?102:141,contextFrames:i?39:0,referenceNodeIds:subjects.map(s=>s.nodeId),
  }))};
  const graph=compileBox(planContinuity(timeline),"seq",ids.map(id=>({id,file:id+".png"})),1);
  const boxes=JSON.parse(graph["100"].inputs.timeline).boxes;
  assert.match(boxes[1].prompt,/<Subject 1> is 小满 in @image3/);
  assert.match(boxes[1].prompt,/<Subject 2> is 阿哲 in @image2/);
  assert.match(boxes[1].prompt,/checkout in @image1/);
  assert.match(boxes[1].prompt,/<d>\[Chinese\] 小满，醒醒。<\/d>/);
  assert.equal(boxes[1].first,undefined);
});

test("ordinary T8 uses the same editable segment text and explicitly ordered image uploads",async()=>{
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale"].map(type=>[type,{}]));
  const ids=subjects.map(s=>s.nodeId);
  const prompt=compileT8Prompt(input).prompt;
  const {graph}=await prepareAllround({prompt,images:[...ids].reverse().map(id=>({id,role:"reference_image"})),
    providerOptions:{"mujiang-comfyui":{pictureNodeIds:ids}}},info,async ref=>({annotated:ref.id+".png"}));
  const director=graph["12"].inputs;
  const shot=JSON.parse(director.timeline_data).segments[0];
  assert.equal(director.global_prompt,"");
  assert.equal(shot.prompt,prompt);
  assert.deepEqual(shot.refs.map(r=>r.imageFile),ids.map(id=>id+".png"));
  assert.equal(shot.genImage,null);
});

test("导演回复须保留原台词并仅引用本镜真实的图片", () => {
  const input = {subjects, row: {dialogue: "小满：“还在跑？”"}};
  const result = compileT8Prompt(input);
  const reply = {prompt: result.prompt, endLedger: "小满站在柜台后的地上"};
  const parse = (prompt) => parseDirectorReply(JSON.stringify({...reply, prompt}), input);
  assert.equal(parse(reply.prompt).endLedger, reply.endLedger);
  assert.match(parse(reply.prompt).prompt, /One unbroken camera take/);
  const anchored = parseDirectorReply(JSON.stringify({...reply, prompt:reply.prompt.replace("[Chinese] ", "")}),
    {...input, backgrounds:["background matches <Picture 2>"]});
  assert.match(anchored.prompt, /<d>\[Chinese\] 还在跑？<\/d>/);
  assert.match(anchored.prompt, /background matches <Picture 2>/);
  const sequenced = parseDirectorReply(JSON.stringify({...reply,prompt:reply.prompt.replace("detailed_description:", "detailed_description: [Shot 1] move, [Shot 2] stop")}), {...input,row:{...input.row,durationSeconds:13}});
  const detail = sequenced.prompt.split("detailed_description:")[1].split("overall_soundscape:")[0];
  assert.doesNotMatch(detail,/\[Shot \d+\]/);
  assert.match(detail,/between 1.0s and 11s/);
  assert.throws(() => parse(reply.prompt.replace("还在跑？", "还在跑吗？")), /台词/);
  assert.throws(() => parse(reply.prompt + "\n<Picture 99>"), /不存在的图片/);
  assert.throws(() => parseDirectorReply(JSON.stringify(reply), {...input, row: {}}), /台词/);
});
