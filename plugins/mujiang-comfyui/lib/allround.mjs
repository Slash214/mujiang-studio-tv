import {readFileSync} from "node:fs";
import {directorPreset, durationPreset, resolutionPreset, setExportSize} from "./presets.mjs";

const template = JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json", import.meta.url), "utf8"));

export async function prepareAllround(request, info, upload) {
  const options = request.providerOptions?.["mujiang-comfyui"] ?? {};
  const tier = options.qualityMode ?? "refine720";
  if (!["fast480", "direct720", "refine720"].includes(tier)) throw new Error("请选择有效的全能 H3 档位");
  const images = (request.images ?? []).filter(ref => ref.role !== "mask");
  if (!images.length || images.length > 9) throw new Error("全能 H3 需要一张首帧图，可再添加最多八张角色参考图");
  const size = resolutionPreset({...request, resolution:"720p"});
  const duration = durationPreset(request) ?? durationPreset({duration:8});
  const portrait = size.aspectRatio === "9:16";
  const long = tier === "direct720" ? 1280 : 864;
  const short = tier === "direct720" ? 736 : 480;
  const graph = structuredClone(template);
  const director = graph["12"].inputs;
  directorPreset(director, duration, {...size, width:portrait ? short : long, height:portrait ? long : short}, "mixed");
  if (tier === "refine720") {
    Object.assign(graph["18"].inputs, {width:portrait ? 736 : 1280, height:portrait ? 1280 : 736});
  } else {
    delete director.refine;
    for (const id of ["18","19","20"]) delete graph[id];
  }
  const video = setExportSize(graph, ["7"], size, "mixed");
  if ((request.extra?.generateAudio ?? request.generateAudio) === false) delete video.audio;
  // The Director uses separate I2V and R2V conditioning paths. For a multi-reference
  // shot, condition on the opening composition as Picture 1 and pin its actual first frame.
  if (images.length > 1) {
    graph.opening = {class_type:"LoadImage", inputs:{image:""}};
    graph.opening_scale = {class_type:"ImageScale", inputs:{...graph[video.images[0]].inputs, image:["opening",0]}};
    graph.remainder = {class_type:"ImageFromBatch", inputs:{image:video.images, batch_index:1, length:duration.frames-1}};
    graph.pinned = {class_type:"ImageBatch", inputs:{image1:["opening_scale",0], image2:["remainder",0]}};
    video.images = ["pinned",0];
  }
  const missing = [...new Set(Object.values(graph).map(node => node.class_type))].filter(type => !info?.[type]);
  if (missing.length) throw new Error("这台 ComfyUI 缺少节点：" + missing.join("、") + "。请在 ComfyUI 安装对应节点，导演台节点来自 AIMixer/ComfyUI_MiniMaxH3_Director。");
  const key = String(request.extra?.idempotencyKey ?? Date.now()).replace(/[^\w-]/g,"").slice(0,40);
  const refs = [];
  for (const [index, ref] of images.entries()) {
    const {annotated} = await upload(ref, key + "-image-" + (index+1));
    refs.push({imageFile:annotated, fileName:annotated, type:"input", index});
  }
  if (graph.opening) graph.opening.inputs.image = refs[0].imageFile;
  director.global_prompt = request.prompt ?? "";
  const timeline = JSON.parse(director.timeline_data);
  Object.assign(timeline.output, {aspectRatio:size.aspect, megapixels:tier === "direct720" ? 0.9 : 0.4, longEdge:long});
  const shot = timeline.segments[0];
  Object.assign(shot, {taskType:refs.length === 1 ? "i2v" : "r2v", prompt:director.global_prompt, genImage:refs[0], refs:refs.length > 1 ? refs : []});
  timeline.batchWorkspaces.mixed.segments = [structuredClone(shot)];
  director.timeline_data = JSON.stringify(timeline);
  return {graph, outputs:["7"]};
}
