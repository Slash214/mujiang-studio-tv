import { samplingTimecodes } from "./director-sampling-prompt.mjs";
import { bindTimelinePictures } from "./t8-prompt.mjs";
import template from "../workflows/continuity-t8.json" with { type: "json" };

const validFrames = (n) =>
  Number.isInteger(n) && n >= 124 && n <= 362 && (n - 5) % 17 === 0;

export function planContinuity(timeline) {
  if (
    timeline?.version !== 1 ||
    timeline.fps !== 24 ||
    !Number.isSafeInteger(timeline.rootSeed) ||
    timeline.rootSeed < 0
  )
    throw new Error("连续段需要版本 1、24fps 和有效种子");
  if (timeline.shots?.length > 4) throw new Error("一次最多生成 4 个连续分镜，请拆段");
  if (!Array.isArray(timeline.shots) || timeline.shots.length < 1)
    throw new Error("连续段至少需要一个分镜");
  let cursor = 0;
  const ids = new Set();
  const shots = timeline.shots.map((s, i) => {
    const context = i ? 39 : 0;
    if (
      !s ||
      typeof s.id !== "string" ||
      !s.id.trim() ||
      ids.has(s.id) ||
      typeof s.prompt !== "string" ||
      !s.prompt.trim()
    )
      throw new Error("分镜编号重复、为空或缺少提示词");
    if (
      s.contextFrames !== context ||
      !validFrames(s.frames + context) ||
      !Number.isInteger(s.frames) ||
      s.frames < 1 ||
      cursor < context
    )
      throw new Error(
        "镜 " + s.id + " 的展示帧数和上下文不满足 124–362 帧、17k+5 档位",
      );
    ids.add(s.id);
    const startFrame = cursor;
    cursor += s.frames;
    return {
      id: s.id,
      ...(Array.isArray(s.referenceNodeIds) && {referenceNodeIds:s.referenceNodeIds}),
      prompt: s.prompt,
      frames: s.frames,
      contextFrames: context,
      startFrame,
      endFrame: cursor,
    };
  });
  const slots = timeline.imageSlotNodeIds;
  if (slots !== undefined && (!Array.isArray(slots) || slots.length > 16 || slots.some(id => typeof id !== "string" || !id) || new Set(slots).size !== slots.length))
    throw new Error("连续段重生成的参考图槽位无效");
  return { imageSlotNodeIds:slots, shots, frames: cursor, rootSeed: timeline.rootSeed, firstFrameNodeId:timeline.firstFrameNodeId };
}

// Each connected image has a stable Timeline slot. A reference mention is
// native ref2va conditioning; only an explicitly bound first frame is a guide.
export function compileBox(plan, sequence, pictures, index) {
  // Previous saved recipes carried one positional start image.
  if (typeof pictures === "string") pictures = [{id:"", file:pictures, first:true}];
  const slots = new Map(pictures.map((picture, i) => [picture.id, "image" + (i+1)]));
  const firstPicture = pictures.find(picture => picture.first);
  const graph = structuredClone(template);
  const boxes = plan.shots.map((s, i) => ({
    id: s.id,
    prompt: bindTimelinePictures(samplingTimecodes(s.prompt, s.contextFrames, 24), s.referenceNodeIds ?? [], slots, !i ? firstPicture?.id : undefined),
    frames: s.frames,
    exact: true,
    seed: plan.rootSeed,
    ...(!i && firstPicture && { first: slots.get(firstPicture.id) }),
  }));
  Object.assign(graph["100"].inputs, {
    name: sequence,
    width: 1280,
    height: 736,
    context_frames: "39",
    carry_audio: true,
    timeline: JSON.stringify({ version: 1, boxes, render_box: index + 1 }),
  });
  Object.assign(graph.ds_h3c_first_frame_scale.inputs, {
    width: 1280,
    height: 736,
  });
  delete graph["100"].inputs["images.image1"];
  delete graph["6"];
  for (const [i,picture] of pictures.entries()) {
    const nodeId = i === 0 ? "6" : "mjref_" + (i+1);
    graph[nodeId] = {class_type:"LoadImage",inputs:{image:picture.file}};
    if (picture.first) graph.ds_h3c_first_frame_scale.inputs.image = [nodeId,0];
    graph["100"].inputs["images.image" + (i+1)] = [picture.first ? "ds_h3c_first_frame_scale" : nodeId, 0];
  }
  if (!firstPicture) delete graph.ds_h3c_first_frame_scale;
  graph["11"].inputs.noise_seed = plan.rootSeed;
  graph.mj_delivery_crop = {
    class_type: "ImageCrop",
    inputs: { image: ["20", 0], width: 1280, height: 720, x: 0, y: 8 },
  };
  Object.assign(graph["101"].inputs, {
    images: ["mj_delivery_crop", 0],
    write_full_video: index === boxes.length - 1,
    fps: 24,
  });
  return graph;
}

export function sequenceVideo(manifest, sequence, shots) {
  if (manifest?.name !== sequence || manifest.version !== 1)
    throw new Error("连续段产物的序列身份不匹配");
  if (
    !Array.isArray(manifest.segments) ||
    manifest.segments.length !== shots.length
  )
    return null;
  for (const [i, s] of shots.entries()) {
    const entry = manifest.segments[i];
    if (
      entry?.index !== i + 1 ||
      entry.timeline?.box !== s.id ||
      entry.context_frames !== s.contextFrames ||
      entry.frames !== s.frames + s.contextFrames ||
      entry.video?.frames !== s.frames ||
      entry.video.fps !== 24 ||
      entry.video.width !== 1280 ||
      entry.video.height !== 720 ||
      !entry.audio_sample_rate
    )
      throw new Error("连续段镜 " + s.id + " 的归属、音轨、尺寸或帧数不符");
  }
  const full = manifest.full_video;
  if (!full) {
    // With just one box the validated segment is already the entire delivery.
    if (shots.length === 1 && manifest.segments[0].video.file === "seg_0001.mp4") return "seg_0001.mp4";
    return null;
  }
  if (full.file !== sequence + "_full.mp4" || !full.sources)
    throw new Error("连续段完整片记录无效");
  return full.file;
}
