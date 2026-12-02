import { oldSavedSegment } from "../lib/saved-segment.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {
  planContinuity,
  compileBox,
  sequenceVideo,
} from "../lib/continuity.mjs";
import { queueSequence, querySequence } from "../lib/sequence-provider.mjs";

const timeline = {
  version: 1,
  fps: 24,
  rootSeed: 42001,
  shots: [141, 102, 102].map((frames, i) => ({
    id: "shot" + i,
    frames,
    contextFrames: i ? 39 : 0,
    prompt: "镜 " + (i + 1),
  })),
};
const plan = planContinuity(timeline);
const manifest = (seq) => ({
  version: 1,
  name: seq,
  segments: plan.shots.map((s, i) => ({
    index: i + 1,
    timeline: { box: s.id },
    frames: s.frames + s.contextFrames,
    context_frames: s.contextFrames,
    audio_sample_rate: 48000,
    video: { frames: s.frames, fps: 24, width: 1280, height: 720 },
  })),
  full_video: { file: seq + "_full.mp4", sources: "digest" },
});

test("345 display frames preserve exactly two 39-frame AV contexts", () => {
  assert.deepEqual(
    plan.shots.map((s) => [s.startFrame, s.endFrame]),
    [
      [0, 141],
      [141, 243],
      [243, 345],
    ],
  );
  for (let i = 0; i < 3; i++) {
    const graph = compileBox(plan, "sample", "beeftv/first.png", i);
    const t = JSON.parse(graph[100].inputs.timeline);
    assert.equal(t.render_box, i + 1);
    assert.equal(t.boxes[0].first, "image1");
    assert.deepEqual(
      t.boxes.map((b) => b.frames),
      [141, 102, 102],
    );
    assert.equal(t.boxes[1].cut, undefined);
    assert.equal(graph[101].inputs.write_full_video, i === 2);
    assert.deepEqual(graph.mj_delivery_crop.inputs, {
      image: ["20", 0],
      width: 1280,
      height: 720,
      x: 0,
      y: 8,
    });
  }
  assert.throws(
    () =>
      planContinuity({
        ...timeline,
        shots: timeline.shots.map((s) => ({ ...s, frames: s.frames + 1 })),
      }),
    /档位/,
  );
  assert.throws(
    () =>
      planContinuity({
        ...timeline,
        shots: timeline.shots.map((s) => ({ ...s, id: "same" })),
      }),
    /编号/,
  );
});

test("history with PreviewText returns only the bound complete movie; polling never queues new work", async () => {
  const saved = new Map();
  const info = Object.fromEntries(
    Object.values(compileBox(plan, "x", "x", 0)).map((n) => [n.class_type, {}]),
  );
  const request = {
    providerOptions: { "mujiang-comfyui": { timeline } },
    images: [{ dataUrl: "data:image/png,frame" }],
  };
  const started = await queueSequence(
    request,
    {},
    {
      info: async () => info,
      upload: async () => ({ annotated: "beeftv/frame.png" }),
      json: async (_ctx, path, opts) => {
        assert.equal(path, "/prompt");
        const { prompt_id: id, prompt, extra_data } = JSON.parse(opts.body);
        saved.set(id, {
          prompt: [0, id, prompt, extra_data],
          outputs: { 101: { text: ["Saved"] } },
          status: {
            status_str: "success",
            completed: true,
            messages: [["execution_success", { timestamp: Date.now() }]],
          },
        });
        return { prompt_id: id };
      },
    },
  );
  const seq = Array.from(saved.values())[0].prompt[3].mujiangContinuity
    .sequence;
  const m = manifest(seq);
  const io = {
    json: async (_ctx, path) => {
      assert.ok(path.startsWith("/history/"));
      const id = path.slice(9);
      return { [id]: saved.get(id) };
    },
    base: () => "http://127.0.0.1:8188",
    fetch: async (_ctx, path) => {
      const u = new URL(path, "http://local");
      assert.equal(u.searchParams.get("subfolder"), "h3_sequences/" + seq);
      return Response.json(m);
    },
  };
  const result = await querySequence(started.taskId, {}, io);
  assert.equal(result.status, "succeeded");
  assert.equal(result.result.videos[0].name, seq + "_full.mp4");
  m.full_video.file = "../wrong.mp4";
  assert.throws(() => sequenceVideo(m, seq, plan.shots), /记录无效/);
  delete m.full_video;
  assert.equal(
    (await querySequence(started.taskId, {}, io)).status,
    "processing",
  );
  m.name = "foreign";
  await assert.rejects(querySequence(started.taskId, {}, io), /身份/);
  m.name = seq;
  m.segments[2].video.frames = 141;
  assert.throws(() => sequenceVideo(m, seq, plan.shots), /镜/);
});

test("retry reconciles the already queued first box before appending remaining boxes", async () => {
  const queue = [];
  let interrupted = false;
  const io = {
    info: async () =>
      Object.fromEntries(
        Object.values(compileBox(plan, "unit", "frame", 0)).map((n) => [
          n.class_type,
          {},
        ]),
      ),
    upload: async () => ({ annotated: "beeftv/first.png" }),
    json: async (_ctx, path, opts) => {
      if (path === "/queue") return { queue_pending: queue };
      if (path.startsWith("/history/")) return {};
      const b = JSON.parse(opts.body);
      if (queue.length === 1 && !interrupted) {
        interrupted = true;
        throw Error("network dropped");
      }
      queue.push([0, b.prompt_id, b.prompt, b.extra_data]);
      return { prompt_id: b.prompt_id };
    },
  };
  const req = {
    extra: { idempotencyKey: "my-runtime-task" },
    images: [{}],
    providerOptions: { "mujiang-comfyui": { timeline } },
  };
  const uncertain = await queueSequence(req, {}, io);
  assert.equal(uncertain.status, "pending");
  assert.ok(uncertain.taskId.includes("~"));
  assert.equal(queue.length, 1);
  const [retry, simultaneous] = await Promise.all([
    queueSequence(req, {}, io),
    queueSequence(req, {}, io),
  ]);
  assert.deepEqual(retry, simultaneous);
  assert.equal(queue.length, 3);
  assert.equal(new Set(queue.map((x) => x[1])).size, 3);
  assert.deepEqual(await queueSequence(req, {}, io), retry);
  assert.equal(queue.length, 3);
});

test("terminal error, lost history, delayed manifest timeout and post-accept network loss never resubmit", async () => {
  const history = new Map();
  const info = Object.fromEntries(
    Object.values(compileBox(plan, "unit", "frame", 0)).map((n) => [
      n.class_type,
      {},
    ]),
  );
  let posts = 0;
  const io = {
    info: async () => info,
    upload: async () => ({ annotated: "frame.png" }),
    executionError: () => "OOM",
    fetch: async () => new Response(null, { status: 404 }),
    json: async (_ctx, path, opts) => {
      if (path === "/queue") return {};
      if (path.startsWith("/history/")) {
        const id = path.slice(9);
        return { [id]: history.get(id) };
      }
      const b = JSON.parse(opts.body);
      posts++;
      history.set(b.prompt_id, {
        prompt: [0, b.prompt_id, b.prompt, b.extra_data],
        outputs: { 101: { text: ["ok"] } },
        status: {
          completed: true,
          status_str: "success",
          messages: [["execution_success", { timestamp: 1 }]],
        },
      });
      if (posts === 2) throw Error("lost response after acceptance");
      return { prompt_id: b.prompt_id };
    },
  };
  const created = await queueSequence(
    { images: [{}], providerOptions: { "mujiang-comfyui": { timeline } } },
    {},
    io,
  );
  assert.equal(posts, 3);
  assert.match((await querySequence(created.taskId, {}, io)).message, /编码/);
  const [first] = history.keys();
  history.get(first).status.status_str = "error";
  assert.match((await querySequence(created.taskId, {}, io)).message, /OOM/);
  history.delete(first);
  assert.match(
    (await querySequence(created.taskId, {}, io)).message,
    /没有记录/,
  );
  assert.equal(posts, 3);
});

test("legacy PreviewText resolves the historical single movie and rejects a later take or traversal", async () => {
  const now = Date.now();
  const single = { ...plan, shots: [{ ...plan.shots[0], frames: 345 }] };
  const graph = compileBox(single, "old-shot", "frame.png", 0);
  const entry = {
    prompt: [0, "job", graph, {}],
    outputs: { 101: { text: ["saved"] } },
    status: {
      messages: [
        ["execution_start", { timestamp: now - 3000 }],
        ["execution_success", { timestamp: now }],
      ],
    },
  };
  const segment = {
    index: 1,
    frames: 345,
    context_frames: 0,
    timeline: { box: single.shots[0].id },
    audio_sample_rate: 48000,
    created: new Date(now - 1000).toISOString(),
    video: { frames: 345, fps: 24, file: "seg_0001.mp4" },
  };
  const m = { version: 1, name: "old-shot", segments: [segment] };
  const io = {
    base: () => "http://comfy",
    fetch: async () => Response.json(m),
  };
  assert.equal(
    (await oldSavedSegment(entry, {}, io)).videos[0].name,
    "seg_0001.mp4",
  );
  segment.created = new Date(now + 30000).toISOString();
  assert.equal(await oldSavedSegment(entry, {}, io), null);
  segment.created = new Date(now - 1000).toISOString();
  segment.video.file = "../another.mp4";
  assert.equal(await oldSavedSegment(entry, {}, io), null);
});

test("replay keeps the original slot mapping, seed and unaffected native H3 boxes", async () => {
  const shots = timeline.shots.map((s,i) => ({...s,referenceNodeIds: [["a"],["b","c"],["c"]][i]}));
  const baseline = {...timeline, rootSeed:99347, shots};
  const replacement = {...baseline, imageSlotNodeIds:["a","new","c"], shots:shots.map((s,i)=>i===1 ? {...s,referenceNodeIds:["new","c"],prompt:"target only"} : s)};
  async function graphs(tl) {
    const compiled=[];
    const io={
      info:async()=>Object.fromEntries(Object.values(compileBox(plan,"test","first",0)).map(node=>[node.class_type,{}])),
      upload:async(_ctx,image)=>({annotated:image.id+".png"}),
      json:async(_ctx,path,opts)=>{
        assert.equal(path,"/prompt");
        const payload=JSON.parse(opts.body);
        compiled.push(payload.prompt);
        return {prompt_id:payload.prompt_id};
      },
    };
    await queueSequence({images:["c","new","a","b"].map(id=>({id})),providerOptions:{"mujiang-comfyui":{timeline:tl}}},{},io);
    assert.equal(compiled.length,3);
    return compiled.map(g=>({boxes:JSON.parse(g["100"].inputs.timeline).boxes,seed:g["11"].inputs.noise_seed,inputs:g["100"].inputs,graph:g}));
  }
  const before=await graphs(baseline), after=await graphs(replacement);
  for (let i=0;i<3;i++){
    assert.equal(after[i].seed,before[i].seed);
    assert.deepEqual(after[i].boxes[0],before[i].boxes[0]);
    assert.deepEqual(after[i].boxes[2],before[i].boxes[2]);
    assert.equal(after[i].boxes[1].prompt,"@image2 @image3 target only");
    const image=after[i].inputs["images.image2"][0];
    assert.equal(after[i].graph[image].inputs.image,"new.png");
  }
});

test("four long shots queue in order with shot-local references, no implicit start frame", async () => {
  const refIds = [["a","b"], ["b"], ["b","c"], ["a"]];
  const shots = [362,323,323,323].map((frames,i) => ({
    id: "row"+i, prompt:"镜头"+i, frames, contextFrames: i ? 39 : 0, referenceNodeIds:refIds[i],
  }));
  const recipe = {...timeline, shots};
  const nodes = Object.values(compileBox(plan, "old", "first.png", 0)).map(n => [n.class_type,{}]);
  const posts = [], uploads = [];
  const receipt = await queueSequence({
    providerOptions: {"mujiang-comfyui":{timeline:recipe}},
    images: ["c","b","a"].map(id => ({id})),
  }, {}, {
    info: async () => Object.fromEntries(nodes),
    upload: async (_,image) => { uploads.push(image.id); return {annotated:image.id+".png"}; },
    json: async (_,path,options) => {
      assert.equal(path,"/prompt");
      const job = JSON.parse(options.body); posts.push(job); return {prompt_id:job.prompt_id};
    },
  });
  assert.equal(receipt.status,"pending");
  assert.equal(posts.length,4);
  assert.deepEqual(uploads,["a","b","c"]);
  const graphs = posts.map(job => job.prompt);
  graphs.forEach((graph,i) => {
    const input = graph["100"].inputs;
    const t = JSON.parse(input.timeline);
    assert.equal(t.render_box,i+1);
    assert.equal(input.context_frames,"39");
    assert.equal(input.carry_audio,true);
    assert.equal(t.boxes[0].first,undefined);
    assert.deepEqual(t.boxes.map(s => s.prompt),["@image1 @image2 镜头0","@image2 镜头1","@image2 @image3 镜头2","@image1 镜头3"]);
    assert.equal(graph["101"].inputs.write_full_video,i===3);
    assert.equal(graph[input["images.image1"][0]].inputs.image,"a.png");
  });
  const state = await querySequence(receipt.taskId,{}, {
    json: async (_,path) => path==="/queue" ? {queue_running:[[0,posts[0].prompt_id]],queue_pending:[]} : {},
  });
  assert.equal(state.status,"processing");
  assert.ok(state.progress > 0 && state.progress < 25);
});

test("an independent one-box tail submits and polls the same receipt to a complete video", async () => {
  const single = { ...timeline, shots: timeline.shots.slice(0, 1) };
  const singlePlan = planContinuity(single);
  let record;
  const started = await queueSequence({providerOptions: {"mujiang-comfyui": {timeline: single}}, images: [{dataUrl:"data:image/png,frame"}]}, {}, {
    info: async () => Object.fromEntries(Object.values(compileBox(singlePlan, "x", "frame.png", 0)).map(n => [n.class_type, {}])),
    upload: async () => ({annotated:"frame.png"}),
    json: async (_ctx, path, opts) => {
      assert.equal(path,"/prompt");
      assert.equal(record, undefined);
      const {prompt_id, prompt, extra_data} = JSON.parse(opts.body);
      record = {prompt:[0,prompt_id,prompt,extra_data], outputs: {101:{text:["saved"]}}, status:{completed:true,status_str:"success"}};
      return {prompt_id};
    },
  });
  const sequence = record.prompt[3].mujiangContinuity.sequence;
  const m = manifest(sequence);
  m.segments = m.segments.slice(0,1);
  delete m.full_video;
  m.segments[0].video.file = "seg_0001.mp4";
  const io = {json: async (_ctx,path) => {assert.equal(path,"/history/"+record.prompt[1]); return {[record.prompt[1]]:record}},
    fetch: async (_ctx,path) => path.includes("manifest.json") ? Response.json(m) : new Response(null),
    base: () => "http://local"};
  const result = await querySequence(started.taskId,{},io);
  assert.equal(result.status,"succeeded");
  assert.equal(result.result.videos[0].name,"seg_0001.mp4");
  m.segments[0].video.file = "../wrong.mp4";
  assert.equal(sequenceVideo(m,sequence,singlePlan.shots),null);
});
