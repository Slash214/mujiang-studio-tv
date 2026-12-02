import { firstPanelUpload } from "./character-panel.mjs";
import { createHash, randomUUID } from "node:crypto";
import { compileBox, planContinuity, sequenceVideo } from "./continuity.mjs";

const prefix = "mjseq:";
const validId = (id) => /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);
export const isSequenceTask = (id) =>
  typeof id === "string" && id.startsWith(prefix);

// Stable per platform submission so recovering a partial POST series can find
// its own boxes after a transport interruption or a provider process restart.
export function derivedId(key, suffix) {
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

const submissions = new Map();

export async function queueSequence(request, ctx, io) {
  const id = request.extra?.idempotencyKey;
  if (!id) return queueOnce(request, ctx, io);
  const owner = JSON.stringify([ctx.config?.baseUrl, id]);
  let pending = submissions.get(owner);
  if (pending) return pending;
  pending = queueOnce(request, ctx, io);
  submissions.set(owner, pending);
  try {
    return await pending;
  } finally {
    submissions.delete(owner);
  }
}

async function queueOnce(request, ctx, io) {
  let plan;
  try {
    plan = planContinuity(
      request.providerOptions?.["mujiang-comfyui"]?.timeline,
    );
  } catch (error) {
    return { status: "failed", message: error.message };
  }
  const images = (request.images ?? []).filter(image => image.role !== "mask");
  const explicit = plan.shots.some(shot => Array.isArray(shot.referenceNodeIds));
  const wanted = explicit ? [...new Set([plan.firstFrameNodeId, ...plan.shots.flatMap(shot => shot.referenceNodeIds ?? [])].filter(Boolean))] : [];
  const slots = plan.imageSlotNodeIds ?? (explicit ? wanted : undefined);
  if (slots && wanted.some(id => !slots.includes(id))) return {status:"failed",message:"连续段参考图缺少原始槽位"};
  const sources = slots ? slots.map(id => images.find(image => image.id === id)) : images.slice(0,1);
  if (!sources.length || sources.some(image => !image))
    return {status:"failed",message:"连续段保存的首帧或参考图未连接，请检查对应分镜的图片"};
  if (sources.length > 16 || plan.shots.some((shot,i) => (shot.referenceNodeIds?.length ?? 0) + (!i && plan.firstFrameNodeId ? 1 : 0) > 9))
    return {status:"failed",message:"连续段最多接入 16 张不同图片，每镜最多 9 张（含首帧）"};
  const pictures = sources.map((image,i) => ({id:image.id, file:"slot"+i+".png", first:explicit ? image.id===plan.firstFrameNodeId : i===0}));
  const key = String(request.extra?.idempotencyKey || randomUUID());
  const sequence = "mj-" + derivedId(key, "sequence");
  const graph = compileBox(plan, sequence, pictures, 0);
  const info = await io.info(ctx);
  const missing = [
    ...new Set(Object.values(graph).map((n) => n.class_type)),
  ].filter((type) => !info[type]);
  if (missing.length)
    return {
      status: "failed",
      message: "连续段缺少 ComfyUI 节点：" + missing.join("、"),
    };
  const options = request.providerOptions?.["mujiang-comfyui"];
  const uploadImage = firstPanelUpload((ref,name) => io.upload(ctx,ref,name), options?.timeline?.firstPanelNodeIds ?? options?.firstPanelNodeIds, ctx.signal);
  for (const [i,image] of sources.entries()) {
    pictures[i].file = (await uploadImage(image,sequence+"-image"+(i+1))).annotated;
  }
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
    const prompt = compileBox(plan, sequence, pictures, i);
    let queued;
    try {
      queued = await io.json(ctx, "/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt_id: ids[i],
          prompt,
          client_id: "mujiang",
          extra_data: { mujiangContinuity: { sequence, index: i + 1, ids } },
        }),
      });
    } catch (error) {
      if (error.status === 400)
        return {
          status: "failed",
          ...(i && { taskId: prefix + ids.join(",") }),
          message:
            "连续段镜 " + (i + 1) + " 未通过 ComfyUI 校验：" + error.message,
        };
      if (ctx.signal?.aborted) throw error;
      // The remote may already have enqueued this box. Only reconcile, never
      // send a second POST based on an ambiguous transport result.
      const present = await locate(ctx, io, ids[i]).catch(() => null);
      if (present && !present.missing) continue;
      return {
        taskId: prefix + ids.join(",") + "~" + Date.now(),
        status: "pending",
      };
    }
    if (queued?.prompt_id !== ids[i])
      return {
        taskId: prefix + ids.join(",") + "~" + Date.now(),
        status: "pending",
      };
  }
  return { taskId: prefix + ids.join(","), status: "pending" };
}

async function locate(ctx, io, id) {
  const entry = (await io.json(ctx, "/history/" + id))?.[id];
  if (entry) return { entry };
  const queue = await io.json(ctx, "/queue");
  if ((queue.queue_running ?? []).some((item) => item[1] === id))
    return { status: "processing" };
  if ((queue.queue_pending ?? []).some((item) => item[1] === id))
    return { status: "pending" };
  // A job can finish between /history and /queue.
  const finished = (await io.json(ctx, "/history/" + id))?.[id];
  return finished ? { entry: finished } : { missing: true };
}

export async function querySequence(taskId, ctx, io) {
  const [receipt, observed] = taskId.slice(prefix.length).split("~");
  const ids = receipt.split(",");
  if (
    ids.length < 1 ||
    ids.length > 4 ||
    !ids.every(validId) ||
    new Set(ids).size !== ids.length
  )
    throw new Error("连续段任务号无效");
  let final, sequence, boxes;
  for (const [i, id] of ids.entries()) {
    const { entry, status } = await locate(ctx, io, id);
    if (status) return { taskId, status: i ? "processing" : status,
      progress: Math.floor(100 * (i + (status === "processing" ? 0.1 : 0)) / ids.length) };
    if (!entry) {
      if (observed && Date.now() - Number(observed) < 30000)
        return { taskId, status: "processing" };
      return {
        taskId,
        status: "failed",
        message:
          "连续段镜 " +
          (i + 1) +
          " 在队列和历史中都没有记录。请检查该镜提交记录和已完成的片段",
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
    const graph = entry.prompt[2];
    const node = graph?.["100"];
    const t =
      node?.class_type === "H3C_Timeline" && JSON.parse(node.inputs.timeline);
    if (
      entry.prompt[1] !== id ||
      node?.inputs?.name !== sequence ||
      graph?.["101"]?.class_type !== "H3C_SaveSegment" ||
      !entry.outputs?.["101"] ||
      t?.render_box !== i + 1 ||
      t?.boxes?.length !== ids.length ||
      (boxes && JSON.stringify(boxes) !== JSON.stringify(t.boxes))
    )
      throw new Error("连续段镜 " + (i + 1) + " 的历史输出与时间线不符");
    boxes = t.boxes;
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
