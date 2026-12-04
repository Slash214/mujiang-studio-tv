import {guardDirectorText} from "./director-sampling-prompt.mjs";
import cameraPills from "../camera-pills/catalog.json" with {type:"json"};
import {readFile} from "node:fs/promises";
import {createHash,randomUUID} from "node:crypto";
import {firstPanelUpload} from "./character-panel.mjs";
import {readFileSync} from "node:fs";
import {presets, directorPreset, durationPreset, resolutionPreset, setExportSize} from "./presets.mjs";

const template = JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json", import.meta.url), "utf8"));

const limits = presets.workflows.find(workflow => workflow.builtinGraph === "workflows/h3-allround-t8.api.json").references;

function checkedAudios(audios = []) {
  if (!Array.isArray(audios) || audios.length > limits.maxAudios) throw new Error(`全能 H3 最多支持 ${limits.maxAudios} 段参考音频`);
  let total = 0;
  for (const [i, audio] of audios.entries()) {
    const ms = audio?.metadata?.durationMs;
    if (!Number.isFinite(ms) || ms < limits.minAudioDurationSeconds * 1000 || ms > limits.maxAudioDurationSeconds * 1000)
      throw new Error(`第 ${i+1} 段参考音频需要已知时长，且须在 ${limits.minAudioDurationSeconds}–${limits.maxAudioDurationSeconds} 秒内`);
    total += ms;
  }
  if (total > limits.maxAudioTotalDurationSeconds * 1000) throw new Error(`参考音频总时长超过 ${limits.maxAudioTotalDurationSeconds} 秒`);
  return audios;
}

export async function prepareAllround(request, info, upload, signal) {
  const options = request.providerOptions?.["mujiang-comfyui"] ?? {};
  const pill = options.cameraPill && cameraPills.find(pill=>pill.id === options.cameraPill);
  if (options.cameraPill && !pill) throw new Error("未知运镜参考视频，请重新选择");
  const tier = options.qualityMode ?? "refine720";
  if (!["fast480", "direct720", "refine720"].includes(tier)) throw new Error("请选择有效的全能 H3 档位");
  const audios = checkedAudios(request.audios);
  const incoming = (request.images ?? []).filter(ref => ref.role !== "mask");
  const ids = options.pictureNodeIds;
  if (ids !== undefined && (!Array.isArray(ids) || ids.some(id=>typeof id !== "string" || !id) || new Set(ids).size !== ids.length))
    throw new Error("全能 H3 的图片顺序无效，请检查分镜绑定");
  const images = ids ? ids.map(id=>incoming.find(ref=>ref.id === id)) : incoming;
  if (images.some(ref=>!ref)) throw new Error("全能 H3 缺少提示词绑定的参考图，请检查分镜连线");
  const uploadImage = firstPanelUpload(upload, options.firstPanelNodeIds, signal);
  if (!images.length || images.length > 9) throw new Error("全能 H3 需要 1 至 9 张图片，可指定一张镜头首帧");
  const openingIndex = images.findIndex(image => image.role === "first_frame");
  if (images.filter(image => image.role === "first_frame").length > 1) throw new Error("全能 H3 只能指定一张镜头首帧");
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
  // Pin only an explicitly bound shot frame. Reference-only shots generate every frame.
  if (openingIndex >= 0 && (images.length > 1 || pill || audios.length)) {
    graph.opening = {class_type:"LoadImage", inputs:{image:""}};
    graph.opening_scale = {class_type:"ImageScale", inputs:{...graph[video.images[0]].inputs, image:["opening",0]}};
    graph.remainder = {class_type:"ImageFromBatch", inputs:{image:video.images, batch_index:1, length:duration.frames-1}};
    graph.pinned = {class_type:"ImageBatch", inputs:{image1:["opening_scale",0], image2:["remainder",0]}};
    video.images = ["pinned",0];
  }
  // An opening plus a single full-length dialogue track is an authored A3a take.
  // Condition the images on it below and export the original performance; the
  // Director audio decoder reconstructs the waveform even at the correct timing.
  if (video.audio && openingIndex >= 0 && audios.length === 1 && !(options.timeline?.shots?.length > 1)
      && Math.abs(audios[0].metadata.durationMs - duration.seconds * 1000) <= 1) {
    graph.dialogue = {class_type:"LoadAudio", inputs:{audio:""}};
    video.audio = ["dialogue",0];
  }
  const missing = [...new Set(Object.values(graph).map(node => node.class_type))].filter(type => !info?.[type]);
  if (missing.length) throw new Error("这台 ComfyUI 缺少节点：" + missing.join("、") + "。请在 ComfyUI 安装对应节点，导演台节点来自 AIMixer/ComfyUI_MiniMaxH3_Director。");
  const key = createHash("sha256").update(String(request.extra?.idempotencyKey || randomUUID())).digest("hex").slice(0,32);
  director.cache_name = "mujiang-"+key;
  const refs = [];
  for (const [index, ref] of images.entries()) {
    const {annotated} = await uploadImage(ref, key + "-image-" + (index+1));
    refs.push({imageFile:annotated, fileName:annotated, type:"input", index});
  }
  if (graph.opening) graph.opening.inputs.image = refs[openingIndex].imageFile;
  const authored = request.prompt ?? "";
  // Structured Director recipes put each complete prompt on its segment only.
  director.global_prompt = ids || /subject_definitions\s*:/i.test(authored) ? "" : authored;
  const timeline = JSON.parse(director.timeline_data);
  Object.assign(timeline.output, {aspectRatio:size.aspect, megapixels:tier === "direct720" ? 0.9 : 0.4, longEdge:long});
  const shot = timeline.segments[0];
  const imageToVideo = openingIndex >= 0 && refs.length === 1 && !pill && !audios.length;
  Object.assign(shot, { taskType: imageToVideo ? "i2v" : "r2v", prompt: authored,
    genImage: openingIndex >= 0 ? refs[openingIndex] : null, startImage: null, refs: imageToVideo ? [] : refs });
  // Director discards standalone audio references on i2v. In r2v the opening
  // image conditions the sampler and the pinned export preserves frame zero.
  if (audios.length) {
    shot.refAudios = [];
    for (const [index, audio] of audios.entries()) {
      const {annotated} = await upload(audio, key + "-audio-" + (index+1));
      shot.refAudios.push({index, audioFile:annotated, fileName:annotated, type:"input"});
    }
  }
  if (graph.dialogue) graph.dialogue.inputs.audio = shot.refAudios[0].audioFile;
  if (pill) {
    const bytes=await readFile(new URL("../camera-pills/"+pill.file,import.meta.url));
    const media=await upload({id:"camera-pill:"+pill.id,dataUrl:"data:video/mp4;base64,"+bytes.toString("base64")},"mujiang-"+pill.id);
    shot.refVideos=[{index:0,videoFile:media.annotated,fileName:media.annotated,type:"input"}];
    const direction="Use <Video 1> for camera placement, motion, shot size, timing and blocking only. Replace every capsule with its corresponding person, never depict capsules or stripes. Rebuild the entire gray set from the scene pictures.";
    if (!shot.prompt.includes(direction)) shot.prompt += "\n"+direction;
  }
  shot.prompt = guardDirectorText(shot.prompt);
  timeline.batchWorkspaces.mixed.segments = [structuredClone(shot)];
  director.timeline_data = JSON.stringify(timeline);
  return {graph, outputs:["7"]};
}
