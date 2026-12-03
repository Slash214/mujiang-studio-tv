import { injectDirector } from "./director.mjs";
import { inputTargets, outputNodeIds, setInput } from "./workflow.mjs";

const kinds = { referenceImage: "image", referenceVideo: "video", referenceAudio: "audio", mask: "mask" };
const slot = field => field.imageOrder > 0 ? field.imageOrder - 1 : field.sourceIndex ?? 0;

export function frameInputs(images, usageSlot) {
  const frameCount = usageSlot === "video_i2v" ? 1 : usageSlot === "video_fl2v" ? 2 : 0;
  if (!frameCount) return images;

  const refs = images.filter(image => image.role !== "mask");
  if (!refs.some(image => image.role)) {
    // Old callers supplied just the frame slots in order.
    if (refs.length > frameCount) throw new Error("请明确指定视频首尾帧，无法从多张参考图判断帧位置");
    return images;
  }
  const starts = refs.filter(image => image.role === "first_frame");
  if (starts.length !== 1) throw new Error("请绑定一张有效的分镜首帧图");
  if (frameCount === 1) return starts;
  const ends = refs.filter(image => image.role === "last_frame");
  if (ends.length !== 1) throw new Error("请绑定一张有效的视频尾帧图");
  return [...starts, ...ends];
}

function canvasField(field, values) {
  if (kinds[field.source] || !values) return field;
  const id = field.nodeId + ":" + field.fieldName;
  const key = ["field:" + id, "source:" + field.source].find(name => Object.hasOwn(values, name));
  const randomKey = "random:" + id;
  if (!key && !Object.hasOwn(values, randomKey)) return field;
  const value = key ? values[key] : field.fieldValue;
  const choices = (field.options ?? []).map(option => option?.value ?? option);
  const option = choices.find(choice => String(choice).split(/\s/)[0] === String(value));
  return {...field, source:"", fieldValue:option ?? value, randomEnabled:values[randomKey] === true};
}

function pruneEmpty(graph, field, omni) {
  const node = graph[field.nodeId];
  if (!node || (!omni && node.class_type !== "LoadImage")) return;
  if (node.inputs[field.fieldName] !== "") {
    if (omni) throw new Error("Omni Reference 未使用的槽位仍含示例文件 " + field.nodeId);
    return;
  }
  for (const consumer of Object.values(graph)) {
    for (const [key, link] of Object.entries(consumer.inputs)) {
      if (!Array.isArray(link) || String(link[0]) !== field.nodeId) continue;
      const allowed = omni ? consumer.class_type === "MiniMaxH3ReferenceToVideo" && key.startsWith("ref_")
        : consumer.class_type === "TextEncodeQwenImage21" && /^images\.image_\d+$/.test(key);
      if (!allowed) {
        if (omni) throw new Error("Omni Reference 空槽位被其他节点使用 " + field.nodeId);
        throw new Error("未连接的参考图仍被其他节点使用 " + field.nodeId);
      }
    }
  }
  for (const consumer of Object.values(graph)) {
    for (const [key, link] of Object.entries(consumer.inputs)) {
      if (Array.isArray(link) && String(link[0]) === field.nodeId) delete consumer.inputs[key];
    }
  }
  delete graph[field.nodeId];
}

function dimensions(request) {
  const size = String(request.aspectRatio ?? "").toLowerCase();
  const pixels = size.match(/^(\d+)\s*[x×]\s*(\d+)$/i);
  if (pixels) return pixels.slice(1).map(Number);
  const ratio = size.match(/^(\d+):(\d+)/)?.slice(1).map(Number);
  if (!ratio || ratio.includes(0)) return [];
  if (request.capability === "image") {
    if (size === "21:9") return [2352,1008];
    const longEdge = size.endsWith("-4k") ? 3840 : size.endsWith("-2k") ? 2048 : 0;
    const scale = longEdge ? longEdge / Math.max(...ratio) : 1024 / Math.min(...ratio);
    return ratio.map(n => Math.round(n * scale / 16) * 16);
  }
  const quality = String(request.resolution ?? "").toLowerCase();
  const aliases = {low:480, auto:720, default:720, medium:720, high:720, "2k":1440, "4k":2160};
  const shortEdge = aliases[quality] ?? Number(quality.replace(/p$/, ""));
  if (!(shortEdge > 0)) return [];
  return ratio.map(n => Math.round(n * shortEdge / Math.min(...ratio) / 2) * 2);
}

function fieldValue(field, request, uploads) {
  const kind = kinds[field.source];
  if (kind) return uploads[kind][slot(field)];
  const fallback = field.fieldValue ?? field.value;
  if (!field.source) {
    if (!field.randomEnabled) return fallback;
    const min = Number(field.min ?? 0);
    const max = Math.min(Number(field.max ?? Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
    return min + Math.floor(Math.random() * (max - min + 1));
  }
  const [width, height] = dimensions(request);
  const size = request.aspectRatio;
  const aspectRatio = size?.split(/[ -]/)[0];
  const sources = {
    prompt: request.prompt, aspectRatio, width, height,
    videoSeconds: request.duration ?? request.extra?.videoSeconds,
    resolution: request.capability === "image" ? size : request.resolution, vquality: request.resolution,
    size, quality: request.quality, count: request.imageCount ?? request.extra?.count,
    systemPrompt: request.instructions, audioFormat: request.extra?.audioFormat,
    audioVoice: request.extra?.audioVoice, audioSpeed: request.extra?.audioSpeed,
    videoGenerateAudio: request.generateAudio, videoWatermark: request.watermark,
  };
  if (!(field.source in sources)) throw new Error("不支持的工作流字段来源 " + field.source);
  let value = sources[field.source];
  if (value == null || value === "") return undefined;
  if (field.options?.length) {
    const options = field.options.map(option => typeof option === "object"
      ? option.value ?? option.id ?? option.key ?? option.label ?? option.name : option);
    const match = options.find(option => String(option).toLowerCase() === String(value).toLowerCase() ||
      (field.source === "aspectRatio" && String(option).split(/\s/)[0] === String(value)));
    value = match ?? fallback;
  }
  if (field.source === "videoSeconds" && value != null) {
    value = Number(String(value).replace(/(?:秒|s)$/i, ""));
    if (field.min != null) value = Math.max(value, Number(field.min));
    if (field.max != null) value = Math.min(value, Number(field.max));
    if (field.step > 0) value = Number(field.min ?? 0) + Math.round((value - Number(field.min ?? 0)) / field.step) * field.step;
  }
  return value;
}

function typedValue(previous, value) {
  if (typeof previous === "boolean") {
    if (["true", "1"].includes(String(value).toLowerCase())) return true;
    if (["false", "0"].includes(String(value).toLowerCase())) return false;
    throw new Error("工作流布尔字段无效");
  }
  if (typeof previous === "number") {
    const number = Number(value);
    if (!Number.isFinite(number)) throw new Error("工作流数字字段无效");
    return number;
  }
  return value;
}

export async function prepareSavedPrompt(prepared, fields, request, upload) {
  const { graph } = prepared;
  const outputs = outputNodeIds(prepared);
  if (!outputs.length) throw new Error("工作流没有输出节点");
  const values = request.providerOptions?.["mujiang-comfyui"]?.workflowParameters;
  const enabled = fields.filter(field => field.enabled !== false && field.safeToOverride !== false)
    .map(field => canvasField(field, values));
  const nodes = Object.values(graph);
  const directors = nodes.filter(node => node.class_type.toLowerCase() === "minimaxh3director");
  const omni = nodes.some(node => node.class_type === "MiniMaxH3ReferenceToVideo");
  const supplied = {
    image: (request.images ?? []).filter(item => item.role !== "mask"),
    mask: (request.images ?? []).filter(item => item.role === "mask"),
    video: request.videos ?? [], audio: request.audios ?? [],
  };
  if (omni) {
    const {image, video, audio} = supplied;
    if (!image.length && !video.length) throw new Error("Omni Reference 至少需要一张图片或一段视频");
    if (image.length > 9 || video.length > 3 || audio.length > 3 || image.length + video.length + audio.length > 12)
      throw new Error("Omni Reference 最多 9 张图片、3 段视频、3 段音频，总计不超过 12 个引用");
  }
  for (const field of enabled) {
    const kind = kinds[field.source];
    if (!kind || supplied[kind][slot(field)]) continue;
    if (field.required) throw new Error("缺少必填参考素材 " + field.nodeId);
    if (omni || kind === "image") pruneEmpty(graph, field, omni);
  }
  const uploads = {image: [], video: [], audio: [], mask: []};
  const key = String(request.extra?.idempotencyKey ?? Date.now()).replace(/[^\w-]/g, "").slice(0, 40);
  for (const [kind, refs] of Object.entries(supplied)) {
    const capacity = Math.max(0, ...enabled.filter(f => kinds[f.source] === kind).map(f => slot(f) + 1));
    if (!directors.length && refs.length > capacity) throw new Error("工作流参考槽位不足 " + kind);
    for (const [index, ref] of refs.entries()) {
      const file = await upload(ref, key + "-" + kind + "-" + (index + 1));
      uploads[kind].push(file.annotated);
    }
  }
  for (const field of enabled) {
    const node = graph[field.nodeId];
    if (!node || !(field.fieldName in node.inputs)) continue;
    if (Array.isArray(node.inputs[field.fieldName])) continue;
    if (node.class_type.toLowerCase() === "int" && field.fieldName === "value") continue;
    if (node.class_type === "ImageResize+" && ["width","height","multiple_of"].includes(field.fieldName)) continue;
    const value = fieldValue(field, request, uploads);
    if (field.required && (value == null || value === "")) throw new Error("工作流必填字段缺失 " + field.fieldName);
    if (value != null) node.inputs[field.fieldName] = typedValue(node.inputs[field.fieldName], value);
  }
  if (request.prompt && !enabled.some(f => f.source === "prompt")) {
    const target = inputTargets(prepared).prompt;
    if (target) setInput(graph, target, request.prompt);
  }
  for (const director of directors) injectDirector(director.inputs, request.prompt?.trim(), uploads);
  return { graph, outputs };
}
