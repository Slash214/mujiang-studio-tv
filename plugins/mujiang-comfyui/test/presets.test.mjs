import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {models, submit} from "../provider.mjs";
import {applyVideoPreset} from "../lib/presets.mjs";

const file = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const presets = await file("../presets.json");
const [iv2, t2v, fast] = presets.workflows;

test("catalog and submit accept only configured MVP IDs, without userdata fallback", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => { throw Error("unexpected network"); });
  const ctx = {config: {workflows: [{workflowId: iv2.id}, {workflowId: "other"}]}};
  assert.deepEqual(await models(ctx), [{id: iv2.id, displayName: iv2.id, capability: "video"}]);
  assert.deepEqual(await models({config: {}}), []);
  for (const model of ["other", "workflows/foo.json", t2v.id]) {
    assert.equal((await submit({model}, ctx)).status, "failed");
  }
  assert.equal(fetch.mock.callCount(), 0);
});

function capture(t, saved, info = {ImageScale:{}}) {
  let graph;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    switch (new URL(url).pathname) {
      case "/api/object_info": return Response.json(info);
      case "/api/upload/image": return Response.json({name: "placeholder.png"});
      case "/api/prompt":
        graph = JSON.parse(init.body).prompt;
        return Response.json({prompt_id: "offline"});
      default: throw Error(url);
    }
  });
  return async request => {
    graph = null;
    const result = await submit({model: saved.workflowId, ...request}, {config: {
      baseUrl: "http://" + (info.ImageScale ? "offline" : "missing") + ".invalid", workflows: [saved],
    }});
    return {result, graph};
  };
}

test("IV2 accepts canvas and protocol size aliases at submission", async t => {
  const send = capture(t, {workflowId: iv2.id, workflowJson: {
    1: {class_type: "MiniMaxH3Director", inputs: {task_type: "i2v", timeline_data: '{"segments":[{}]}'}},
    2: {class_type: "CreateVideo", inputs: {images:["1",0]}},
    3: {class_type: "SaveVideo", inputs: {video:["2",0]}},
  }});
  for (const [request, width, height] of [
    [{vquality:"720", size:"16:9"}, 1280, 720],
    [{resolution:"720", aspectRatio:"16:9"}, 1280, 720],
    [{vquality:720, size:"portrait"}, 720, 1280],
    [{resolution:"720P", aspectRatio:"1280x720"}, 1280, 720],
    [{resolution:"720p", aspectRatio:"9:16"}, 720, 1280],
    [{resolution:"1080", aspectRatio:"landscape"}, 1920, 1080],
    [{resolution:1080, aspectRatio:"1080×1920"}, 1080, 1920],
    [{resolution:"1080P", aspectRatio:"1920X1080"}, 1920, 1080],
    [{resolution:"1080p", aspectRatio:"portrait"}, 1080, 1920],
  ]) {
    const {result, graph} = await send(request);
    assert.equal(result.status, "pending", result.message);
    const output = graph[graph[2].inputs.images[0]].inputs;
    assert.deepEqual([output.width, output.height], [width, height]);
  }
  for (const [vquality, size] of [["480", "16:9"], ["720", "square"], ["1080", "512x512"]]) {
    const {result, graph} = await send({vquality, size});
    assert.equal(result.status, "failed");
    assert.equal(graph, null);
    assert.ok(result.message.includes(JSON.stringify(vquality)) && result.message.includes(JSON.stringify(size)));
  }
});

test("FastH3 feeds aligned seconds to the expression and uses the linked size selector", async t => {
  const workflowJson = await file("../../../fixtures/workflows/fasth3-omni-r2v-8step.json");
  const fields = Object.entries(workflowJson).flatMap(([nodeId, node]) => {
    const media = {LoadImage: ["image", "referenceImage", 200], LoadVideo: ["video", "referenceVideo", 220],
      LoadAudio: ["audio", "referenceAudio", 230]}[node.class_type];
    return media ? [{nodeId, fieldName: media[0], source: media[1], sourceIndex: Number(nodeId) - media[2]}] : [];
  });
  const send = capture(t, {workflowId: fast.id, workflowJson, fields});
  assert.deepEqual(presets.durations.map(p => p.frames), Array.from({length:15}, (_, i) => 124 + 17*i));
  for (const {frames, seconds} of presets.durations) {
    assert.equal(seconds, frames / 24);
    const {result, graph} = await send({providerOptions: {"mujiang-comfyui": {frames}}, duration: 3,
      images: [{dataUrl:"data:image/png,x"}], aspectRatio: "9:16", resolution: "1080p", extra: {generateAudio:false}});
    assert.equal(result.status, "pending", result.message);
    assert.equal(graph[132].inputs.value, seconds);
    assert.deepEqual(graph[136].inputs.length, ["131", 1]);
    assert.deepEqual(graph[131].inputs, workflowJson[131].inputs);
    assert.equal(graph[115].inputs.aspect_ratio, "9:16 (Portrait Widescreen)");
    assert.equal(graph[115].inputs.megapixels, 1.9775390625);
    assert.deepEqual(graph[graph[130].inputs.images[0]].inputs, {image:["122",0], width:1080, height:1920, upscale_method:"lanczos", crop:"center"});
    assert.equal(graph[130].inputs.audio, undefined);
  }
});

test("Director applies legacy fractional seconds, active segment, sizing and audio settings", async t => {
  const original = {
    output:{mode:"fixed", width:864, height:480}, gen:{defaultFrameCount:124}, segments:[{}],
    batchWorkspaces:{t2v:{segments:[{}]}, i2v:{segments:[{},{}]}},
  };
  const inputs = {task_type:"t2v", timeline_data:JSON.stringify(original)};
  const send = capture(t, {workflowId:t2v.id, workflowJson:{
    1:{class_type:"MiniMaxH3Director", inputs}, 2:{class_type:"MiniMaxH3DirectorRefine", inputs:{megapixels:2}},
    3:{class_type:"CreateVideo", inputs:{images:["1",0],audio:["5",0]}}, 4:{class_type:"SaveVideo",inputs:{video:["3",0]}},
  }});
  for (const [seconds,frames] of [[3,124], [5.8,141], [6,158], [15.0833,362]]) {
    const {result, graph} = await send({duration:5, extra:{videoSeconds:String(seconds)}, aspectRatio:"9:16",resolution:"720p"});
    assert.equal(result.status, "pending", result.message);
    const timeline = JSON.parse(graph[1].inputs.timeline_data);
    assert.equal(graph[1].inputs.total_frames,frames);
    assert.equal(timeline.gen.defaultFrameCount,frames);
    assert.equal(timeline.segments[0].durationSec,frames/24);
    assert.equal(timeline.batchWorkspaces.t2v.segments[0]._videoFrameCount,frames);
    assert.deepEqual(timeline.batchWorkspaces.i2v,original.batchWorkspaces.i2v);
    assert.deepEqual([timeline.output.width,timeline.output.height],[704,1280]);
    assert.deepEqual(graph[3].inputs.audio,["5",0]);
    assert.equal(graph[2].inputs.megapixels,0.87890625);
  }
  for (const request of [{providerOptions:{"mujiang-comfyui":{frames:125}}}, {resolution:"4k"}]) {
    assert.equal((await send(request)).result.status,"failed");
  }
  assert.match((await send({extra:{videoSeconds:"15.5"}})).result.message, /最大档位.*362/);
  original.batchWorkspaces.t2v.segments.push({});
  inputs.timeline_data=JSON.stringify(original);
  const {result,graph}=await send({duration:6});
  assert.match(result.message,/多段/);
  assert.equal(graph,null);
});

test("exact export size is idempotent and isolates shared consumers", async () => {
  const graph = await file("../../../fixtures/workflows/fasth3-omni-r2v-8step.json");
  graph.preview = {class_type:"PreviewVideo", inputs:{video:["130",0]}};
  graph.still = {class_type:"PreviewImage", inputs:{images:["122",0]}};
  const original = structuredClone(graph[130]);
  const request = {resolution:"720p", aspectRatio:"16:9"};
  applyVideoPreset(graph, request, fast, ["92"]);
  const video = graph[graph[92].inputs.video[0]].inputs;
  const scale = graph[video.images[0]];
  assert.deepEqual(scale.inputs, {image:["122",0],width:1280,height:720,upscale_method:"lanczos",crop:"center"});
  assert.deepEqual(graph[130], original);
  assert.deepEqual(graph.preview.inputs.video, ["130",0]);
  assert.deepEqual(graph.still.inputs.images, ["122",0]);
  assert.deepEqual(video.audio, original.inputs.audio);
  assert.equal(video.fps, original.inputs.fps);
  const count = Object.keys(graph).length;
  applyVideoPreset(graph, {...request, resolution:"1080p", generateAudio:false}, fast, ["92"]);
  assert.equal(Object.keys(graph).length, count);
  assert.deepEqual([scale.inputs.width,scale.inputs.height], [1920,1080]);
  assert.deepEqual(scale.inputs.image, ["122",0]);
  assert.equal(video.audio, undefined);
  assert.deepEqual(graph[130], original);
  video.images = ["unknown",0];
  assert.throws(() => applyVideoPreset(graph,request,fast,["92"]), /VAEDecode/);
  graph[92].inputs.video = ["unknown",0];
  assert.throws(() => applyVideoPreset(graph,request,fast,["92"]), /CreateVideo/);
  assert.throws(() => applyVideoPreset(graph,request,fast,[]), /SaveVideo/);
});

test("submit reports missing ImageScale before uploading or queuing", async t => {
  const workflowJson = await file("../../../fixtures/workflows/fasth3-omni-r2v-8step.json");
  const send = capture(t, {workflowId:fast.id,workflowJson,fields:[]}, {});
  const {result,graph} = await send({});
  assert.match(result.message, /缺少.*ImageScale/);
  assert.equal(graph, null);
});
