import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {models, query, submit} from "../provider.mjs";
import {prepareSavedPrompt} from "../lib/saved.mjs";
import {prepareWorkflow} from "../lib/workflow.mjs";
import {injectDirector} from "../lib/director.mjs";

const baseUrl = "http://comfy.test";
const iv2 = {
  workflowId: "IV2-图生视频", capability: "video", usageSlot: "video_i2v", fields: [],
  workflowJson: {
    12: {class_type: "MiniMaxH3Director", inputs: {task_type: "i2v", total_frames: 496,
      timeline_data: JSON.stringify({totalFrames: 124, global: {}, segments: [{}]})}},
    6: {class_type: "CreateVideo", inputs: {images: ["12", 0], fps: 24}},
    7: {class_type: "SaveVideo", inputs: {video: ["6", 0]}},
  },
};

test("saved model discovery, multipart upload, submit, queue and output retrieval", async t => {
  const ctx = {config: {baseUrl, workflows: [iv2]}, log() {}};
  let submitted;
  let finished = false;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(path);
    switch (path) {
      case "/api/object_info": return Response.json({ImageScale:{}});
      case "/api/upload/image":
        assert.equal(await init.body.get("image").text(), "frame");
        return Response.json({name: "frame.png", subfolder: "beeftv"});
      case "/api/prompt":
        submitted = JSON.parse(init.body);
        return Response.json({prompt_id: "job"});
      case "/api/history/job":
        return Response.json(finished ? {job: {outputs: {7: {videos: [{filename: "clip.mp4"}]}}}} : {});
      case "/api/queue": return Response.json({queue_pending: [[0,"job"]]});
      default: throw Error(path);
    }
  });
  assert.equal((await models(ctx))[0].id, iv2.workflowId);
  const request = {model: iv2.workflowId, prompt: "开门", duration: 3, resolution: "720p",
    images: [{dataUrl:"data:image/png,frame"}]};
  assert.deepEqual(await submit(request, ctx), {status:"pending", taskId:"job"});
  const inputs = submitted.prompt["12"].inputs;
  const timeline = JSON.parse(inputs.timeline_data);
  assert.equal(timeline.totalFrames, 124);
  assert.equal(inputs.total_frames, 124);
  assert.deepEqual([timeline.output.width, timeline.output.height], [1280, 704]);
  assert.equal(inputs.global_prompt, "开门");
  assert.equal(timeline.global.genImage.fileName, "beeftv/frame.png");
  assert.deepEqual(timeline.global.genImage, timeline.segments[0].genImage);
  assert.equal((await query("job", request, ctx)).status,"pending");
  finished = true;
  assert.match((await query("job", request, ctx)).result.videos[0].url, /clip.mp4/);
  assert.equal(calls.filter(path => path === "/api/prompt").length, 1);
});

test("FastH3 removes only unused empty Omni references and keeps the template intact", async () => {
  const graph = JSON.parse(await readFile(new URL("../../../fixtures/workflows/fasth3-omni-r2v-8step.json",import.meta.url)));
  const fields = [];
  for (const [start,count,fieldName,source] of [[200,9,"image","referenceImage"],[220,3,"video","referenceVideo"],[230,3,"audio","referenceAudio"]]) {
    for (let index=0; index<count; index++) fields.push({nodeId:String(start+index),fieldName,source,sourceIndex:index});
  }
  fields.push({nodeId:"132", fieldName:"value", source:"videoSeconds", min:5, max:15, step:1});
  const build = request => prepareSavedPrompt(prepareWorkflow(graph), fields, request, async () => ({annotated:"a.png"}));
  const result = await build({images:[{}],duration:7});
  assert.equal(result.graph[132].inputs.value,7);
  assert.equal(result.graph[200].inputs.image,"a.png");
  assert.equal(result.graph[201],undefined);
  assert.ok(graph[201]);
  await assert.rejects(build({audios:[{}]}),/至少/);
  await assert.rejects(build({images:Array(10).fill({})}),/最多/);
  graph[201].inputs.image = "example.png";
  await assert.rejects(build({images:[{}]}),/示例文件/);
  graph[201].inputs.image = "";
  graph[92].inputs.other = ["201",0];
  await assert.rejects(build({images:[{}]}),/其他节点/);
});

test("IV2 and FL2V submit the selected frames when a character sheet is first", async t => {
  const image = (id, role) => ({id, role, dataUrl: "data:image/png," + id});
  const sheet = image("sheet", "reference_image");
  const shot = image("shot", "first_frame");
  const tail = image("tail", "last_frame");
  const uploaded = [];
  let timeline;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    switch (new URL(url).pathname) {
      case "/api/object_info": return Response.json({ImageScale:{}});
      case "/api/upload/image": {
        const id = await init.body.get("image").text();
        uploaded.push(id);
        return Response.json({name: id + ".png"});
      }
      case "/api/prompt":
        timeline = JSON.parse(JSON.parse(init.body).prompt["12"].inputs.timeline_data);
        return Response.json({prompt_id: "job"});
      default: throw new Error("unexpected request " + url);
    }
  });
  for (const [workflowId, mode] of [[iv2.workflowId, "i2v"], ["FL2V-首尾帧生视频", "fl2v"]]) {
    const saved = structuredClone(iv2);
    saved.workflowId = workflowId;
    saved.workflowJson[12].inputs.task_type = mode;
    const ctx = {config: {baseUrl, workflows: [saved]}};
    const request = {model: workflowId, images: [sheet, tail, shot]};
    uploaded.length = 0;
    const result = await submit(request, ctx);
    assert.equal(result.status, "pending", result.message);
    assert.equal(timeline.global.genImage.imageFile, "shot.png");
    assert.equal(timeline.segments[0].genImage.imageFile, "shot.png");
    if (mode === "fl2v") {
      assert.equal(timeline.segments[0].startImage.imageFile, "shot.png");
      assert.equal(timeline.segments[0].endImage.imageFile, "tail.png");
    }
    assert.deepEqual(uploaded, mode === "i2v" ? ["shot"] : ["shot", "tail"]);
    uploaded.length = 0;
    const rejected = await submit({...request, images: [sheet]}, ctx);
    assert.equal(rejected.status, "failed");
    assert.match(rejected.message, /首帧/);
    assert.deepEqual(uploaded, []);
  }
});

test("Director media roles follow task type and never synthesize timeline segments", () => {
  const media = {image:["first.png","last.png"], video:["ref.mp4"], audio:["ref.wav"]};
  for (const mode of ["t2v","i2v","fl2v","r2v","v2v","rv2v"]) {
    const inputs = {task_type:mode, timeline_data:JSON.stringify({
      global:{}, segments:[{}, {prompt:"keep"}], video:{}, keyframes:[{},{}], totalFrames:124,
    })};
    injectDirector(inputs, "scene", media);
    const {global,segments,keyframes,video,totalFrames} = JSON.parse(inputs.timeline_data);
    assert.equal(totalFrames,124);
    assert.equal(segments[1].prompt,"keep");
    assert.equal(keyframes[1].imageFile,"last.png");
    assert.equal(global.refAudios[0].audioFile,"ref.wav");
    if (mode === "fl2v") assert.equal(segments[0].endImage.imageFile,"last.png");
    if (mode === "i2v") assert.equal(global.genImage.fileName,"first.png");
    if (["r2v","rv2v"].includes(mode)) assert.equal(segments[0].refs[1].imageFile,"last.png");
    if (["v2v","rv2v"].includes(mode)) assert.equal(video.videoFile,"ref.mp4");
  }
  const empty = {task_type:"fl2v",timeline_data:'{"global":{},"segments":[]}'};
  injectDirector(empty, "scene", media);
  assert.deepEqual(JSON.parse(empty.timeline_data).segments,[]);
});

test("Qwen edit removes unused blank image links and returns the advanced save node", async () => {
  const graph = {
    1:{class_type:"LoadImage",inputs:{image:""}},
    2:{class_type:"LoadImage",inputs:{image:""}},
    3:{class_type:"TextEncodeQwenImage21",inputs:{"images.image_1":["1",0],"images.image_2":["2",0]}},
    4:{class_type:"SaveImageAdvanced",inputs:{}},
  };
  const fields = ["1","2"].map((nodeId,sourceIndex) => ({nodeId,sourceIndex,fieldName:"image",source:"referenceImage"}));
  const {graph: ready, outputs} = await prepareSavedPrompt(prepareWorkflow(graph), fields,
    {images:[{}]}, async () => ({annotated:"ref.png"}));
  assert.deepEqual(outputs,["4"]);
  assert.equal(ready[1].inputs.image,"ref.png");
  assert.equal(ready[2],undefined);
  assert.deepEqual(ready[3].inputs,{"images.image_1":["1",0]});
});

test("node-specific parameters override only the selected mapped scalar", async () => {
  const graph = {1:{class_type:"PrimitiveFloat",inputs:{value:5}},2:{class_type:"SaveVideo",inputs:{}}};
  const fields = [{nodeId:"1",fieldName:"value",source:"videoSeconds"}];
  const request = {duration:5,providerOptions:{"mujiang-comfyui":{workflowParameters:{"field:1:value":"8"}}}};
  const {graph: ready} = await prepareSavedPrompt(prepareWorkflow(graph),fields,request);
  assert.equal(ready[1].inputs.value,8);
  assert.equal(graph[1].inputs.value,5);
});
