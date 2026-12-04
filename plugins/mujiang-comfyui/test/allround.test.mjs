import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {submit} from "../provider.mjs";

const template = JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json", import.meta.url)));
const info = Object.fromEntries([...Object.values(template).map(n => n.class_type), "ImageScale","ImageFromBatch","ImageBatch","LoadImage","LoadAudio"].map(k => [k,{}]));
const model = "全能 H3 · T8";
const ctx = {config:{baseUrl:"http://h3.test",workflows:[{workflowId:model}]}};

test("built-in H3 maps all three tiers, frame counts, orientation, sound and reference roles", async t => {
  let graph;
  t.mock.method(globalThis,"fetch",async(url,init) => {
    if (new URL(url).pathname.startsWith("/api/history/")) return Response.json({});
    switch (new URL(url).pathname) {
      case "/api/queue": return Response.json({queue_pending:[],queue_running:[]});
      case "/api/object_info": return Response.json(info);
      case "/api/upload/image": return Response.json({name:init.body.get("image").name});
      case "/api/prompt": graph = JSON.parse(init.body).prompt; return Response.json({prompt_id:"shot"});
      default: throw Error(url);
    }
  });
  for (const tier of [undefined,"fast480","direct720"]) {
    for (const portrait of [true,false]) {
      const multi = tier !== "fast480";
      const images = [{role:"first_frame", dataUrl:"data:image/png,x"}, ...(multi ? [{role:"reference_image",dataUrl:"data:image/png,x"}] : [])];
      const request = {model,images,prompt:"开门",aspectRatio:portrait ? "9:16" : "16:9",
        extra:{generateAudio:multi,idempotencyKey:"shot"},providerOptions:{"mujiang-comfyui":{frames:141,qualityMode:tier}}};
      const outcome = await submit(request,ctx);
      assert.equal(outcome.status,"pending",outcome.message);
      const director = graph[12].inputs;
      const timeline = JSON.parse(director.timeline_data);
      const short = tier === "direct720" ? 736 : 480, long = tier === "direct720" ? 1280 : 864;
      assert.deepEqual([director.width,director.height],portrait ? [short,long] : [long,short]);
      assert.equal(director.total_frames,141);
      assert.equal(Boolean(graph[18]),tier === undefined);
      assert.equal(Boolean(graph[6].inputs.audio),multi);
      const shot = timeline.segments[0];
      assert.match(shot.prompt,/\n开门\n/);
      assert.equal(shot.taskType,multi ? "r2v" : "i2v");
      assert.match(shot.genImage.imageFile,/^[a-f0-9]{32}-image-1\.png$/);
      assert.deepEqual(timeline.batchWorkspaces.mixed.segments,[shot]);
      if (multi) {
        assert.equal(shot.refs[1].imageFile,shot.genImage.imageFile.replace("-1.png","-2.png"));
        assert.equal(graph.opening.inputs.image,shot.genImage.imageFile);
        assert.equal(graph.remainder.inputs.length,140);
      }
      const scale = graph.mujiang_final_scale_7.inputs;
      assert.deepEqual([scale.width,scale.height],portrait ? [720,1280] : [1280,720]);
    }
  }
});

test("missing Director nodes fail before any upload or prompt",async t => {
  const {MiniMaxH3Director,...partial} = info;
  const calls = [];
  t.mock.method(globalThis,"fetch",async url => {calls.push(new URL(url).pathname);return Response.json(partial);});
  const outcome = await submit({model,images:[{}]},ctx);
  assert.equal(outcome.status,"failed");
  assert.match(outcome.message,/AIMixer\/ComfyUI_MiniMaxH3_Director/);
  assert.deepEqual(calls,["/api/object_info"]);
});

test("reference-only shots never populate an opening frame or splice frame zero", async () => {
  const {prepareAllround} = await import("../lib/allround.mjs");
  for (const roles of [["reference_image"], ["reference_image", "reference_image"], [undefined, undefined]]) {
    const images = roles.map((role, index) => ({role, file: index ? "scene.png" : "character-sheet.png"}));
    const {graph} = await prepareAllround({images, prompt:"雨夜街景"}, info, async image => ({annotated:image.file}));
    const timeline = JSON.parse(graph["12"].inputs.timeline_data);
    const shot = timeline.segments[0];
    assert.equal(shot.taskType, "r2v");
    assert.deepEqual(shot.refs.map(ref => ref.imageFile), images.map(ref => ref.file));
    assert.equal(shot.genImage, null);
    assert.equal(shot.startImage, null);
    assert.equal(graph.opening, undefined);
    assert.equal(graph.pinned, undefined);
    assert.deepEqual(timeline.batchWorkspaces.mixed.segments, [shot]);
  }
});

test("reference audio uploads keep cable order, reach both Director workspaces and pin the selected opening", async t => {
  const uploaded = [];
  const graphs = [];
  t.mock.method(globalThis,"fetch",async(url,init) => {
    switch (new URL(url).pathname) {
      case "/api/object_info": return Response.json(info);
      case "/api/upload/image": {
        const file = init.body.get("image");
        uploaded.push(await file.text());
        return Response.json({name:file.name, subfolder:"beeftv"});
      }
      case "/api/prompt": graphs.push(JSON.parse(init.body).prompt); return Response.json({prompt_id:"accepted"});
      default: throw Error(url);
    }
  });
  const images = [{id:"opening", role:"first_frame", dataUrl:"data:image/png,frame"}];
  const clip = (id, durationMs) => ({id, metadata:{durationMs}, dataUrl:"data:audio/wav,"+id});
  for (const durations of [[15000], [2000,3000,10000], []]) {
    const audios = durations.map((ms,i) => clip(["z","a","b"][i],ms));
    uploaded.length = 0;
    const result = await submit({model, images, audios, prompt:"Use <Audio 1>"},ctx);
    assert.equal(result.status,"pending",result.message);
    assert.deepEqual(uploaded,["frame",...audios.map(item=>item.id)]);
    const graph = graphs.at(-1);
    const timeline = JSON.parse(graph[12].inputs.timeline_data);
    const shot = timeline.segments[0];
    assert.deepEqual(timeline.batchWorkspaces.mixed.segments,[shot]);
    assert.equal(shot.taskType,audios.length ? "r2v" : "i2v");
    assert.equal(shot.refAudios.length,audios.length);
    for (const [i,entry] of shot.refAudios.entries()) {
      assert.equal(entry.index,i);
      assert.match(entry.audioFile,new RegExp("beeftv/.+-audio-"+(i+1)+"\\.wav$"));
      assert.equal(entry.fileName,entry.audioFile);
      assert.equal(entry.type,"input");
    }
    if (audios.length) {
      assert.deepEqual(graph[6].inputs.images,["pinned",0]);
      assert.equal(graph.opening.inputs.image,shot.refs[0].imageFile);
      assert.equal(graph.remainder.inputs.batch_index,1);
    } else {
      assert.deepEqual(shot.refs,[]);
      assert.ok(shot.genImage.imageFile);
      assert.equal(graph.pinned,undefined);
    }
  }
  uploaded.length = 0;
  for (const durations of [[2000,2000,2000,2000],[1999],[15001],[10000,5001],[undefined]]) {
    const result = await submit({model,images,audios:durations.map((ms,i)=>clip(String(i),ms))},ctx);
    assert.equal(result.status,"failed");
    assert.match(result.message,/参考音频/);
  }
  assert.deepEqual(uploaded,[]);
  assert.equal(graphs.length,3);
});

test("full-length A3a dialogue conditions the sampler and uses the same file for export", async () => {
  const {prepareAllround} = await import("../lib/allround.mjs");
  for (const [ms, sound, replace, expected] of [[6583,true,undefined,"12"], [6583,true,false,"12"], [6583,true,true,"dialogue"], [6583,false,true,null], [6500,true,true,"error"]]) {
    const request = {images:[{id:"key",role:"first_frame"}], audios:[{id:"line", metadata:{durationMs:ms}}],
      generateAudio:sound, providerOptions:{"mujiang-comfyui":{frames:158, replaceDialogueTrack:replace}}};
    if (expected === "error") {
      await assert.rejects(prepareAllround(request,info,async () => assert.fail("unexpected upload")), /与成片等长/);
      continue;
    }
    const {graph} = await prepareAllround(request,info, async ref=>({annotated:ref.id}));
    const shot = JSON.parse(graph[12].inputs.timeline_data).segments[0];
    assert.equal(shot.refAudios[0].audioFile,"line");
    assert.equal(graph[6].inputs.audio?.[0] ?? null,expected);
    assert.equal(graph.dialogue?.inputs.audio,expected==="dialogue" ? "line" : undefined);
  }
});
