import { readFileSync } from "node:fs";

export const presets = JSON.parse(readFileSync(new URL("../presets.json", import.meta.url), "utf8"));

function durationPreset(request) {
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
  return presets.durations.find(entry => entry.seconds >= seconds) ?? presets.durations.at(-1);
}

function resolutionPreset(request) {
  if (!request.resolution && !request.aspectRatio) return null;
  const resolution = presets.resolutions.find(entry => entry.id === (request.resolution || "720p"));
  const ratio = request.aspectRatio || "16:9";
  if (!resolution || !["16:9", "9:16"].includes(ratio)) throw new Error("请选择 720p 或 1080p 以及横屏或竖屏");
  const {width, height} = resolution;
  return {
    width: ratio === "16:9" ? width : height,
    height: ratio === "16:9" ? height : width,
    megapixels: width * height / 1e6,
    aspect: ratio === "16:9" ? "16:9 (Widescreen)" : "9:16 (Portrait Widescreen)",
  };
}

function directorPreset(inputs, duration, size, mode) {
  if (!(duration || size)) return;
  const timeline = JSON.parse(inputs.timeline_data);
  if (duration) {
    const {frames, seconds} = duration;
    for (const segments of [timeline.segments, timeline.batchWorkspaces?.[mode]?.segments]) {
      if (!segments) continue;
      if (segments.length > 1) throw new Error("多段请在导演台里编辑");
      if (segments.length) Object.assign(segments[0], {
        frameCount: frames, length: frames, _videoFrameCount: frames, durationSec: seconds, frameRate: presets.fps,
      });
    }
    inputs.total_frames = timeline.totalFrames = frames;
    inputs.frame_rate = timeline.frameRate = presets.fps;
    timeline.durationSec = seconds;
    if (timeline.gen) timeline.gen.defaultFrameCount = frames;
  }
  if (size) {
    const width = Math.round(size.width / 32) * 32;
    const height = Math.round(size.height / 32) * 32;
    Object.assign(inputs, {width, height});
    Object.assign(timeline, {width, height});
    timeline.output = {...timeline.output, mode: "fixed", width, height};
  }
  inputs.timeline_data = JSON.stringify(timeline);
}

function linkedInputs(graph, link, slot, type) {
  if (!Array.isArray(link) || link[1] !== slot || graph[link[0]]?.class_type !== type)
    throw new Error("工作流缺少连接的 " + type);
  return graph[link[0]].inputs;
}

export function applyVideoPreset(graph, request, preset) {
  const duration = durationPreset(request);
  const size = resolutionPreset(request);
  const mode = preset.usageSlot.slice("video_".length);
  const nodes = Object.values(graph);
  if (mode === "r2v") {
    const omni = nodes.find(node => node.class_type === "MiniMaxH3ReferenceToVideo")?.inputs;
    if (!omni) throw new Error("缺少 Omni Reference 节点");
    if (duration) {
      const expr = linkedInputs(graph, omni.length, 1, "ComfyMathExpression");
      linkedInputs(graph, expr["values.a"], 0, "PrimitiveFloat").value = duration.seconds;
    }
    if (size) {
      const selector = linkedInputs(graph, omni.width, 0, "ResolutionSelector");
      if (selector !== linkedInputs(graph, omni.height, 1, "ResolutionSelector")) throw new Error("宽高必须连接同一分辨率节点");
      Object.assign(selector, {aspect_ratio: size.aspect, megapixels: size.megapixels});
    }
  } else {
    const director = nodes.find(node => node.class_type === "MiniMaxH3Director")?.inputs;
    if (!director || !String(director.task_type).startsWith(mode)) throw new Error("导演台任务类型与工作流不符");
    directorPreset(director, duration, size, mode);
    if (size) {
      for (const node of nodes) {
        if (node.class_type === "MiniMaxH3DirectorRefine") node.inputs.megapixels = size.megapixels;
      }
    }
  }
  if ((request.extra?.generateAudio ?? request.generateAudio) === false) {
    for (const node of nodes) if (node.class_type === "CreateVideo") delete node.inputs.audio;
  }
}
