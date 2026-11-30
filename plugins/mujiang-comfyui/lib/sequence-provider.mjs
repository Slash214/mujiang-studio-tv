import { createHash, randomUUID } from "node:crypto";
import { compileBox, planContinuity, sequenceVideo } from "./continuity.mjs";

const prefix = "mjseq:";
const validId = (id) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);
export const isSequenceTask = (id) =>
  typeof id === "string" && id.startsWith(prefix);

// Stable per platform submission so recovering a partial POST series can find
// its own boxes after a transport interruption or a provider process restart.
function derivedId(key, suffix) {
  const bytes = createHash("sha256")
    .update(key)
    .update("\0")
    .update(suffix)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 0x50;
  bytes[8] = (bytes[8] & 63) | 0x80;
  const hex = bytes.toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export async function queueSequence(request, ctx, io) {
  let plan;
  try {
    plan = planContinuity(
      request.providerOptions?.["mujiang-comfyui"]?.timeline,
    );
  } catch (error) {
    return { status: "failed", message: error.message };
  }
  const image = request.images?.find((x) => x.role !== "mask");
  if (!image) return { status: "failed", message: "连续段需要首镜的首帧图" };
  const key = String(request.extra?.idempotencyKey || randomUUID());
  const sequence = "mj-" + derivedId(key, "sequence");
  const graph = compileBox(plan, sequence, "first.png", 0);
  const info = await io.info(ctx);
  const missing = [
    ...new Set(Object.values(graph).map((n) => n.class_type)),
  ].filter((type) => !info[type]);
  if (missing.length)
    return {
      status: "failed",
      message: "连续段缺少 ComfyUI 节点：" + missing.join("、"),
    };
  const uploaded = await io.upload(ctx, image, sequence + "-first");
  const ids = plan.shots.map((_, i) => derivedId(key, "box-" + i));
  for (let i = 0; i < ids.length; i++) {
    if (request.extra?.idempotencyKey) {
      // Check queue before history: a job finishing between reads is in history.
      const queue = await io.json(ctx, "/queue");
      const queued = [
        ...(queue.queue_pending ?? []),
        ...(queue.queue_running ?? []),
      ].find((item) => item[1] === ids[i]);
      const existing =
        queued ?? (await io.json(ctx, "/history/" + ids[i]))?.[ids[i]]?.prompt;
      if (existing) {
        const bound = existing[3]?.mujiangContinuity;
        if (
          bound?.sequence !== sequence ||
          bound?.index !== i + 1 ||
          JSON.stringify(bound.ids) !== JSON.stringify(ids)
        )
          throw new Error("连续段已有任务的身份不符，已停止追加镜头");
        continue;
      }
    }
    const prompt = compileBox(plan, sequence, uploaded.annotated, i);
    const queued = await io.json(ctx, "/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        prompt_id: ids[i],
        prompt,
        client_id: "mujiang",
        extra_data: { mujiangContinuity: { sequence, index: i + 1, ids } },
      }),
    });
    if (queued?.prompt_id !== ids[i])
      throw new Error("连续段未取得预期的 ComfyUI 任务号，请检查队列");
  }
  return { taskId: prefix + ids.join(","), status: "pending" };
}

export async function querySequence(taskId, ctx, io) {
  const ids = taskId.slice(prefix.length).split(",");
  if (ids.length < 2 || ids.length > 4 || !ids.every(validId))
    throw new Error("连续段任务号无效");
  let final;
  let sequence;
  for (const [i, id] of ids.entries()) {
    const entry = (await io.json(ctx, "/history/" + id))?.[id];
    if (!entry) {
      const queue = await io.json(ctx, "/queue");
      if (
        [...(queue.queue_running ?? []), ...(queue.queue_pending ?? [])].some(
          (item) => item[1] === id,
        )
      )
        return { taskId, status: i ? "processing" : "pending" };
      return {
        taskId,
        status: "failed",
        message: "连续段镜 " + (i + 1) + " 的任务已离开队列且缺少历史记录",
      };
    }
    const meta = entry.prompt?.[3]?.mujiangContinuity;
    if (
      !meta ||
      meta.index !== i + 1 ||
      !meta.sequence?.startsWith("mj-") ||
      !validId(meta.sequence.slice(3)) ||
      (sequence && sequence !== meta.sequence) ||
      JSON.stringify(meta.ids) !== JSON.stringify(ids)
    )
      throw new Error("连续段历史与提交身份不匹配");
    sequence = meta.sequence;
    if (entry.status?.status_str === "error")
      return {
        taskId,
        status: "failed",
        message:
          "连续段镜 " +
          (i + 1) +
          " 生成失败：" +
          io.executionError(entry.status.messages),
      };
    if (!entry.status?.completed) return { taskId, status: "processing" };
    final = entry;
  }
  const timeline = JSON.parse(final.prompt[2]["100"].inputs.timeline);
  const shots = timeline.boxes.map((b, i) => ({
    id: b.id,
    frames: b.frames,
    contextFrames: i ? 39 : 0,
  }));
  const uri = (name) =>
    "/view?" +
    new URLSearchParams({
      filename: name,
      type: "output",
      subfolder: "h3_sequences/" + sequence,
    });
  const response = await io.fetch(ctx, uri("manifest.json"));
  const manifest = response.ok ? await response.json() : null;
  if (!response.ok && response.status !== 404)
    throw new Error("无法读取连续段 manifest：" + response.status);
  const name = manifest && sequenceVideo(manifest, sequence, shots);
  const completedAt = final.status.messages?.find(
    ([kind]) => kind === "execution_success",
  )?.[1]?.timestamp;
  const ready = name && (await io.fetch(ctx, uri(name), { method: "HEAD" }));
  if (ready && !ready.ok && ready.status !== 404)
    throw new Error("无法读取连续段完整片：" + ready.status);
  if (!ready?.ok) {
    if (!completedAt || Date.now() - completedAt > 120000)
      return {
        taskId,
        status: "failed",
        message: "连续段已完成采样，但完整片仍未编码就绪",
      };
    return { taskId, status: "processing" };
  }
  return {
    taskId,
    status: "succeeded",
    result: {
      videos: [
        {
          kind: "video",
          name,
          mimeType: "video/mp4",
          url: io.base(ctx) + "/api" + uri(name),
        },
      ],
    },
  };
}
