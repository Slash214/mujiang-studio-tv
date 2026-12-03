import {prepareDirectorSequence} from "./lib/director-sequence.mjs";
import { prepareH3Image } from "./lib/h3-image.mjs";
import { prepareAllround } from "./lib/allround.mjs";
import {oldSavedSegment} from "./lib/saved-segment.mjs";
import {derivedId,isSequenceTask,queueSequence,querySequence} from "./lib/sequence-provider.mjs";
import { missingNodeTypes, needsObjectInfo, prepareWorkflow } from "./lib/workflow.mjs";
import { frameInputs, prepareSavedPrompt } from "./lib/saved.mjs";
import { presets, applyVideoPreset, resolutionPreset } from "./lib/presets.mjs";
const OBJECT_INFO_TTL = 5 * 60 * 1000;
// 任务既不在队列也不在历史里，连续查到这么多次就当丢了（通常是 ComfyUI 重启过）。
const MISSING_LIMIT = 3;

/** @param {import("@beeftv/plugin-sdk").ProviderModuleContext} ctx */
function baseUrl(ctx) {
  const raw = String(ctx.config?.baseUrl ?? "").trim().replace(/\/+$/, "");
  if (!raw) throw new Error("请先在模型服务里填写 ComfyUI 的服务地址");
  return raw.replace(/\/api$/, "");
}

async function comfy(ctx, path, init = {}) {
  const url = `${baseUrl(ctx)}/api${path}`;
  let response;
  try {
    response = await fetch(url, { cache: "no-store", ...init, signal: ctx.signal });
  } catch (error) {
    if (ctx.signal?.aborted) throw error;
    throw new Error("连不上 ComfyUI。请确认 ComfyUI 已经启动，服务地址也填对了");
  }
  return response;
}

async function comfyJSON(ctx, path, init) {
  const response = await comfy(ctx, path, init);
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    // 留给下面按状态码报错。
  }
  if (!response.ok) {
    const error = new Error(body?.error?.message || body?.error || text.slice(0, 200) || `HTTP ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

const objectInfoCache = new Map();

async function objectInfo(ctx, force = false) {
  const key = baseUrl(ctx);
  const cached = objectInfoCache.get(key);
  if (!force && cached && Date.now() - cached.at < OBJECT_INFO_TTL) return cached.data;
  const data = await comfyJSON(ctx, "/object_info");
  objectInfoCache.set(key, { at: Date.now(), data });
  return data;
}

async function prepare(ctx, raw) {
  let info = await objectInfo(ctx);
  const missing = needsObjectInfo(raw) ? missingNodeTypes(raw, info) : [];
  if (!info?.ImageScale || missing.length) info = await objectInfo(ctx, true);
  if (!info?.ImageScale) throw new Error("这台 ComfyUI 缺少成片尺寸节点 ImageScale");
  if (needsObjectInfo(raw)) {
    const unavailable = missingNodeTypes(raw, info);
    if (unavailable.length) throw new Error("这台 ComfyUI 缺少节点：" + unavailable.join("、"));
  }
  return prepareWorkflow(raw, info);
}

function mediaBytes(reference) {
  const dataUrl = String(reference.dataUrl ?? "");
  const match = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(dataUrl);
  if (match) {
    const body = match[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match[3]));
    return { body, mimeType: match[1] || reference.mimeType };
  }
  return null;
}

async function readMedia(reference, ctx) {
  const inline = mediaBytes(reference);
  if (inline) return inline;
  const url = String(reference.url ?? "");
  if (!/^https?:\/\//i.test(url)) throw new Error("有一个参考素材没有可下载的地址");
  const response = await fetch(url, { signal: ctx.signal });
  if (!response.ok) throw new Error(`下载参考素材失败：HTTP ${response.status}`);
  return { body: Buffer.from(await response.arrayBuffer()), mimeType: response.headers.get("content-type") || reference.mimeType };
}

const EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};

// 素材传进 ComfyUI 的 input 目录。文件名带上 BeefTV 的提交编号，重复提交会覆盖同一个文件。
async function upload(ctx, reference, name) {
  const { body, mimeType } = await readMedia(reference, ctx);
  const extension = EXTENSIONS[String(mimeType ?? "").split(";")[0].trim()] ?? "bin";
  const form = new FormData();
  form.append("image", new Blob([body], { type: mimeType || "application/octet-stream" }), `${name}.${extension}`);
  form.append("type", "input");
  form.append("subfolder", "beeftv");
  form.append("overwrite", "true");
  const saved = await comfyJSON(ctx, "/upload/image", { method: "POST", body: form });
  const annotated = saved.subfolder ? `${saved.subfolder}/${saved.name}` : saved.name;
  const viewQuery = new URLSearchParams({
    filename: saved.name,
    subfolder: saved.subfolder ?? "",
    type: saved.type ?? "input",
  });
  return { annotated, url: `${baseUrl(ctx)}/api/view?${viewQuery}` };
}



function nodeErrorMessage(body) {
  const lines = [];
  for (const [nodeId, detail] of Object.entries(body?.node_errors ?? {})) {
    for (const error of detail?.errors ?? []) {
      lines.push(`节点 ${nodeId}（${detail.class_type}）：${error.details || error.message}`);
    }
  }
  const head = body?.error?.message || "ComfyUI 拒绝了这个工作流";
  return lines.length > 0 ? `${head}：${lines.slice(0, 3).join("；")}` : head;
}

/** 读工作流、填输入、传素材。全部成功才有东西可提交；这里出错时 ComfyUI 还没有这个任务。 */
async function preparePrompt(request, ctx) {
  const preset = presets.workflows.find(({id}) => id === request.model);
  const saved = preset && ctx.config.workflows?.find(item => item.workflowId === preset.id);
  if (!saved) throw new Error("请选择已配置的幕匠本机工作流");
  const capability = preset.capability || "video";
  if (request.capability && request.capability !== capability) throw new Error("所选工作流与任务媒体类型不符");
  if (capability === "image") {
    const compile = preset.id === "moss-image-t2i-bbox" ? (await import("./lib/moss-image.mjs")).prepareMossImage : prepareH3Image;
    return compile(request, await objectInfo(ctx, true), (ref,name) => upload(ctx,ref,name));
  }
  if (preset.builtinGraph) {
    return prepareAllround(request, await objectInfo(ctx, true), (ref, name) => upload(ctx, ref, name), ctx.signal);
  }
  const size = resolutionPreset(request);
  // The host resolves canvas frame node IDs to protocol media roles before upload.
  const images = frameInputs(request.images ?? [], preset.usageSlot);
  const normalized = {...request, images, resolution: size.resolution, aspectRatio: size.aspectRatio};
  const raw = typeof saved.workflowJson === "string" ? JSON.parse(saved.workflowJson) : saved.workflowJson;
  const prepared = await prepare(ctx, raw);
  const ready = await prepareSavedPrompt(prepared, saved.fields ?? [], normalized, (reference, name) => upload(ctx, reference, name));
  applyVideoPreset(ready.graph, normalized, preset, ready.outputs, size);
  return ready;
}

/** @type {import("@beeftv/plugin-sdk").ProviderModule["submit"]} */
export async function submit(request, ctx) {
  const sequence = request.providerOptions?.["mujiang-comfyui"]?.timeline;
  if (sequence && sequence.version !== 2) return queueSequence(request,ctx,{info:objectInfo,upload,json:comfyJSON});
  const idempotencyKey=request.extra?.idempotencyKey;
  if (!idempotencyKey || !(sequence || presets.workflows.some(p=>p.id===request.model && p.builtinGraph && !p.capability))) {
    return submitPrompt(request,ctx,sequence);
  }
  const id=derivedId(String(idempotencyKey),"director");
  const key=JSON.stringify([baseUrl(ctx),id]);
  const existing=directorSubmissions.get(key);
  if (existing) return existing;
  const operation=recoverOrSubmit(request,ctx,sequence,id);
  directorSubmissions.set(key,operation);
  try {return await operation;} finally {directorSubmissions.delete(key);}
}

const directorSubmissions=new Map();

async function recoverOrSubmit(request,ctx,sequence,id) {
  // A running item may finish during lookup. Read the queue before history.
  const queue=await comfyJSON(ctx,"/queue");
  const prior=[...(queue.queue_running ?? []),...(queue.queue_pending ?? [])].find(entry=>entry[1]===id)
    ?? (await comfyJSON(ctx,"/history/"+id))?.[id]?.prompt;
  if (prior) {
    if (prior[3]?.beeftv?.directorSubmission!==id) return {status:"failed",message:"ComfyUI 任务号已被其他提交占用"};
    return {taskId:id,status:"pending"};
  }
  return submitPrompt(request,ctx,sequence,id);
}

async function submitPrompt(request,ctx,sequence,id) {
  // 没提交就出错是确定的失败，要把原因告诉用户；抛出去会被当成「提交结果不明」。
  const prepare = async () => sequence ? prepareDirectorSequence(request, await objectInfo(ctx,true), (ref,name)=>upload(ctx,ref,name), ctx.signal) : preparePrompt(request,ctx);
  const ready = await prepare().catch((error) => {
    if (ctx.signal?.aborted) throw error;
    return { status: "failed", message: error.message };
  });
  if (ready.status === "failed") return ready;

  let queued;
  try {
    queued = await comfyJSON(ctx, "/prompt", {
      method: "POST",
      headers: { "content-type": "application/json" },
      // 要取的输出节点存在 extra_data 里，查询时从 /history 读回来，不用再读一遍工作流。
      body: JSON.stringify({ ...(id && {prompt_id:id}), prompt: ready.graph, client_id: "beeftv", extra_data: { beeftv: { ...(id && {directorSubmission:id}), outputs: ready.outputs, capability: request.capability || presets.workflows.find(p => p.id === request.model)?.capability || "video" } } }),
    });
  } catch (error) {
    // 400 是 ComfyUI 校验没过，任务肯定没建；别的错误说不准，交给 BeefTV 按提交结果不明处理。
    if (error.status === 400) return { status: "failed", message: nodeErrorMessage(error.body) };
    throw error;
  }
  if (!queued?.prompt_id) throw new Error("ComfyUI 没有返回任务号");
  return { taskId: queued.prompt_id, status: "pending" };
}

const missingCounts = new Map();

function executionError(messages) {
  for (const [type, detail] of messages ?? []) {
    if (type === "execution_error") {
      const where = detail?.node_type ? `节点 ${detail.node_type} 出错：` : "";
      return `${where}${detail?.exception_message || "ComfyUI 运行失败"}`.trim();
    }
    if (type === "execution_interrupted") return "任务在 ComfyUI 里被中断了";
  }
  return "ComfyUI 运行失败";
}

const VIDEO_EXT = /\.(mp4|webm|mov|m4v|mkv)$/i;
const AUDIO_EXT = /\.(mp3|wav|flac|ogg|opus|m4a)$/i;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mp3: "audio/mpeg", wav: "audio/wav", flac: "audio/flac", ogg: "audio/ogg", opus: "audio/opus", m4a: "audio/mp4" };

function collectOutputs(ctx, entry, capability) {
  const wanted = entry.prompt?.[3]?.beeftv?.outputs;
  const result = { images: [], videos: [], audios: [] };
  for (const [nodeId, output] of Object.entries(entry.outputs ?? {})) {
    if (Array.isArray(wanted) && wanted.length > 0 && !wanted.includes(nodeId)) continue;
    for (const value of Object.values(output ?? {})) {
      if (!Array.isArray(value)) continue;
      for (const file of value) {
        if (!file || typeof file.filename !== "string" || (file.type && file.type !== "output")) continue;
        const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" });
        const extension = file.filename.split(".").pop()?.toLowerCase() ?? "";
        const reference = { url: `${baseUrl(ctx)}/api/view?${query}`, name: file.filename, mimeType: MIME[extension] };
        if (capability === "video" && VIDEO_EXT.test(file.filename)) result.videos.push({ ...reference, kind: "video" });
        else if (capability === "audio" && AUDIO_EXT.test(file.filename)) result.audios.push({ ...reference, kind: "audio" });
        else if (capability === "image" && MIME[extension]?.startsWith("image/")) result.images.push({ ...reference, kind: "image" });
      }
    }
  }
  return result;
}

/** @type {import("@beeftv/plugin-sdk").ProviderModule["query"]} */
export async function query(taskId, request, ctx) {
  if (isSequenceTask(taskId)) return querySequence(taskId,ctx,{json:comfyJSON,fetch:comfy,base:baseUrl,executionError});
  const history = await comfyJSON(ctx, `/history/${encodeURIComponent(taskId)}`);
  const entry = history?.[taskId];
  if (entry) {
    missingCounts.delete(taskId);
    if (entry.status?.status_str === "error") return { taskId, status: "failed", message: executionError(entry.status.messages) };
    if (entry.status && entry.status.completed === false) return { taskId, status: "processing" };
    const capability = entry.prompt?.[3]?.beeftv?.capability || request?.capability || presets.workflows.find(p => p.id === request?.model)?.capability || "video";
    const result = collectOutputs(ctx, entry, capability);
    if (result.images.length + result.videos.length + result.audios.length === 0) {
      const recovered = await oldSavedSegment(entry,ctx,{fetch:comfy,base:baseUrl});
      if (recovered) return {taskId,status:"succeeded",result:recovered};
      return { taskId, status: "failed", message: "工作流跑完了，但没有产出图片、视频或音频" };
    }
    return { taskId, status: "succeeded", result };
  }
  const queue = await comfyJSON(ctx, "/queue");
  const has = (items) => (items ?? []).some((item) => item?.[1] === taskId);
  if (has(queue?.queue_running)) return { taskId, status: "processing" };
  if (has(queue?.queue_pending)) return { taskId, status: "pending" };
  const misses = (missingCounts.get(taskId) ?? 0) + 1;
  missingCounts.set(taskId, misses);
  if (misses < MISSING_LIMIT) return { taskId, status: "processing" };
  missingCounts.delete(taskId);
  return { taskId, status: "failed", message: "ComfyUI 里找不到这个任务，可能 ComfyUI 重启过。请重新生成" };
}

/** @type {NonNullable<import("@beeftv/plugin-sdk").ProviderModule["models"]>} */
export async function models(ctx) {
  return presets.workflows.flatMap(({id, title, capability}) => {
    const saved = ctx.config.workflows?.find(item => item.workflowId === id);
    return saved ? [{id, displayName: saved.title || title || id, capability: capability || "video"}] : [];
  });
}
