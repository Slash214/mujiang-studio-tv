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
        shots: timeline.shots.map((s) => ({ ...s, frames: s.frames + 17 })),
      }),
    /拆段/,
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
  await assert.rejects(queueSequence(req, {}, io), /network/);
  const retry = await queueSequence(req, {}, io);
  assert.equal(queue.length, 3);
  assert.equal(new Set(queue.map((x) => x[1])).size, 3);
  assert.deepEqual(await queueSequence(req, {}, io), retry);
  assert.equal(queue.length, 3);
});
