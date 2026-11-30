import { readFileSync } from "node:fs";

export const presets = JSON.parse(readFileSync(new URL("../presets.json", import.meta.url), "utf8"));

export function durationPreset(request) {
  const frames = request.providerOptions?.["mujiang-comfyui"]?.frames;
  if (frames != null) {
    const preset = presets.durations.find(entry => entry.frames === frames);
    if (!preset) throw new Error("请选择有效的 H3 帧数档位");
    return preset;
  }
  // 宿主的 duration 是整数，原始 videoSeconds 也可能是小数。
  const raw = request.extra?.videoSeconds || request.duration;
  if (!raw) return null;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("视频秒数必须是正数");
  const last = presets.durations.at(-1);
  if (seconds > last.seconds) throw new Error(`视频时长超过最大档位（${last.frames} 帧）`);
  return presets.durations.find(entry => entry.seconds >= seconds);
}

export function resolutionPreset(request) {
  const rawQuality = request.resolution ?? request.vquality;
  const rawSize = request.aspectRatio ?? request.size;
  const quality = String(rawQuality ?? "").trim().toLowerCase() || "720p";
  const resolution = presets.resolutions.find(entry => entry.id === quality || entry.id === quality + "p");
  const size = String(rawSize ?? "").trim().toLowerCase() || "16:9";
  let ratio;
  if (["16:9", "landscape", "横屏", "16:9 (widescreen)"].includes(size)) ratio = "16:9";
  else if (["9:16", "portrait", "竖屏", "9:16 (portrait widescreen)"].includes(size)) ratio = "9:16";
  else {
    const pixels = /^([1-9]\d{0,5})\s*[x×]\s*([1-9]\d{0,5})$/.exec(size);
    if (pixels && Number(pixels[1]) !== Number(pixels[2])) ratio = Number(pixels[1]) > Number(pixels[2]) ? "16:9" : "9:16";
  }
  if (!resolution || !ratio) throw new Error(`请选择 720p 或 1080p 以及横屏或竖屏（收到分辨率 ${JSON.stringify(rawQuality)}，画幅 ${JSON.stringify(rawSize)}）`);
  const {width, height} = resolution;
  return {
    resolution: resolution.id, aspectRatio: ratio,
    width: ratio === "16:9" ? width : height,
    height: ratio === "16:9" ? height : width,
    megapixels: width * height / (1024 * 1024),
    aspect: ratio === "16:9" ? "16:9 (Widescreen)" : "9:16 (Portrait Widescreen)",
  };
}

// Python round 在正好半格时取偶数，和节点及 Go 的 RoundToEven 一致。
function canvasDimension(pixels) {
  const units = pixels / 32;
  const lower = Math.floor(units);
  return 32 * (units - lower === 0.5 ? lower + lower % 2 : Math.round(units));
}

export function directorPreset(inputs, duration, size, mode) {
  const timeline = JSON.parse(inputs.timeline_data);
  const branches = [timeline.segments, timeline.batchWorkspaces?.[mode]?.segments];
  if (branches.some(segments => segments?.length > 1)) throw new Error("多段请在导演台里编辑");
  if (duration) {
    const {frames, seconds} = duration;
    for (const segments of branches) {
      if (segments?.length) Object.assign(segments[0], {
        frameCount: frames, length: frames, _videoFrameCount: frames, durationSec: seconds, frameRate: presets.fps,
      });
    }
    inputs.total_frames = timeline.totalFrames = frames;
    inputs.frame_rate = timeline.frameRate = presets.fps;
    timeline.durationSec = seconds;
    if (timeline.gen) timeline.gen.defaultFrameCount = frames;
  }
  const width = canvasDimension(size.width);
  const height = canvasDimension(size.height);
  Object.assign(inputs, {width, height});
  Object.assign(timeline, {width, height});
  timeline.output = {...timeline.output, mode: "fixed", width, height};
  inputs.timeline_data = JSON.stringify(timeline);
}

function linkedInputs(graph, link, slot, type) {
  if (!Array.isArray(link) || link[1] !== slot || graph[link[0]]?.class_type !== type)
    throw new Error("工作流缺少连接的 " + type);
  return graph[link[0]].inputs;
}

function nextNodeId(graph) {
  return String(1 + Math.max(0, ...Object.keys(graph).filter(id => /^\d+$/.test(id)).map(Number)));
}

function consumers(graph, id) {
  return Object.values(graph).flatMap(node => Object.values(node.inputs).filter(
    link => Array.isArray(link) && link[0] === id
  )).length;
}

// 只沿宿主实际取回的 SaveVideo 改图。共享的视频节点按分支复制。
export function setExportSize(graph, outputs, size, mode) {
  const saves = outputs.filter(id => graph[id]?.class_type === "SaveVideo");
  if (saves.length !== 1) throw new Error("成片需要一个可识别的 SaveVideo 输出");
  const save = graph[saves[0]].inputs;
  const scaleId = "mujiang_final_scale_" + saves[0];
  let video = linkedInputs(graph, save.video, 0, "CreateVideo");
  let image = video.images;
  const oldScale = Array.isArray(image) && image[1] === 0 ? graph[image[0]] : null;
  const ownScale = oldScale?.class_type === "ImageScale" && (image[0] === scaleId || oldScale._meta?.title === "幕匠成片尺寸");
  if (ownScale) image = oldScale.inputs.image;
  linkedInputs(graph, image, 0, mode === "r2v" ? "VAEDecode" : "MiniMaxH3Director");

  if (consumers(graph, save.video[0]) > 1) {
    const id = nextNodeId(graph);
    const clone = structuredClone(graph[save.video[0]]);
    graph[id] = clone;
    save.video = [id, 0];
    video = clone.inputs;
  }
  const inputs = {image, upscale_method: "lanczos", width: size.width, height: size.height, crop: "center"};
  if (ownScale && consumers(graph, video.images[0]) === 1) {
    oldScale.inputs = inputs;
  } else {
    const id = Object.hasOwn(graph, scaleId) ? nextNodeId(graph) : scaleId;
    graph[id] = {class_type: "ImageScale", inputs, _meta: {title: "幕匠成片尺寸"}};
    video.images = [id, 0];
  }
  return video;
}

export function applyVideoPreset(graph, request, preset, outputs, size = resolutionPreset(request)) {
  const duration = durationPreset(request);
  const mode = preset.usageSlot.slice("video_".length);
  const nodes = Object.values(graph);
  if (mode === "r2v") {
    const omni = nodes.find(node => node.class_type === "MiniMaxH3ReferenceToVideo")?.inputs;
    if (!omni) throw new Error("缺少 Omni Reference 节点");
    if (duration) {
      const expr = linkedInputs(graph, omni.length, 1, "ComfyMathExpression");
      linkedInputs(graph, expr["values.a"], 0, "PrimitiveFloat").value = duration.seconds;
    }
    const selector = linkedInputs(graph, omni.width, 0, "ResolutionSelector");
    if (selector !== linkedInputs(graph, omni.height, 1, "ResolutionSelector")) throw new Error("宽高必须连接同一分辨率节点");
    Object.assign(selector, {aspect_ratio: size.aspect, megapixels: size.megapixels});
  } else {
    const director = nodes.find(node => node.class_type === "MiniMaxH3Director")?.inputs;
    if (!director || !String(director.task_type).startsWith(mode)) throw new Error("导演台任务类型与工作流不符");
    directorPreset(director, duration, size, mode);
    for (const node of nodes) {
      if (node.class_type === "MiniMaxH3DirectorRefine") node.inputs.megapixels = size.megapixels;
    }
  }
  const video = setExportSize(graph, outputs, size, mode);
  if ((request.extra?.generateAudio ?? request.generateAudio) === false) delete video.audio;
}
