import {samplingTimecodes} from "./director-sampling-prompt.mjs";
import {addTimeJumpCards} from "./time-jump.mjs";
import {createHash, randomUUID} from "node:crypto";
import {prepareAllround} from "./allround.mjs";

const directorOverlapFrames = 22;

export async function prepareDirectorSequence(request, info, upload, signal) {
  const options = request.providerOptions["mujiang-comfyui"];
  const plan = options.timeline;
  if (plan.version !== 2 || plan.fps !== 24 || !Number.isSafeInteger(plan.rootSeed) || plan.rootSeed < 0 ||
      !Array.isArray(plan.shots) || plan.shots.length < 1 || plan.shots.length > 4)
    throw new Error("Director 连续段需要 1 至 4 个分镜、24 fps 和有效种子");
  if (request.audios?.length && plan.shots[0].endAnchorNodeId) throw new Error("导演台首尾帧段无法同时使用参考音频，请使用单首帧");
  const images = new Map((request.images ?? []).filter(ref => ref.role !== "mask").map(ref => [ref.id,ref]));
  const cache = new Map();
  const segments = [];
  let graph;
  let cursor = 0;
  for (const [index, shot] of plan.shots.entries()) {
    const count = shot.frames;
    if (!Number.isInteger(count) || count < 124 || count > 362 || (count-5)%17 !== 0 ||
        !shot.id || segments.some(s=>s.id === shot.id) || !shot.prompt?.trim())
      throw new Error("Director 分镜需要唯一编号、提示词和有效帧数");
    const opening = index === 0 && plan.firstFrameNodeId;
    const ids = [...new Set([opening,...(shot.referenceNodeIds ?? [])].filter(Boolean))];
    if (ids.some(id => !images.has(id))) throw new Error("Director 分镜缺少已绑定的参考图");
    const refs = ids.map(id => ({...images.get(id),role:id === opening ? "first_frame" : "reference"}));
    const prepared = await prepareAllround({...request,prompt:shot.prompt,images:refs,audios:index === 0 ? request.audios : [],
      providerOptions:{"mujiang-comfyui":{...options, frames:count, cameraPill:shot.endAnchorNodeId ? undefined : shot.cameraPill, pictureNodeIds:ids,firstPanelNodeIds:plan.firstPanelNodeIds}}},
      info,async (ref,name) => {
        if (!cache.has(ref.id)) cache.set(ref.id,await upload(ref,name+"-"+cache.size));
        return cache.get(ref.id);
      },signal);
    // The single-shot wrapper pins an explicit first image after decoding. In multi-shot mode
    // Director itself owns that guide; postprocessing the entire export would truncate it.
    if (!graph) {
      graph = prepared.graph;
      if (graph.pinned && !request.audios?.length) {
        const video = graph[graph["7"].inputs.video[0]];
        video.inputs.images = graph.remainder.inputs.image;
        delete graph.pinned; delete graph.remainder; delete graph.opening_scale; delete graph.opening;
      }
    }
    const segment=JSON.parse(prepared.graph["12"].inputs.timeline_data).segments[0];
    if (shot.endAnchorNodeId) {
      const image = images.get(shot.endAnchorNodeId);
      if (!image) throw new Error("Director 分镜缺少结尾锚点图");
      if (!cache.has(image.id)) cache.set(image.id,await upload(image,"mujiang-end-anchor-"+index));
      const file = cache.get(image.id).annotated;
      Object.assign(segment,{taskType:"fl2v",startImage:opening ? (segment.genImage || segment.refs[0]) : null,
        genImage:null, endImage:{index:1,imageFile:file,fileName:file,type:"input"},refs:[],refVideos:[]});
    }
    const carry=index>0 && !["time_jump","location_change","reset"].includes(shot.transition);
    segment.prompt = samplingTimecodes(segment.prompt, carry ? directorOverlapFrames : 0, plan.fps, {
      visibleFrames:count, cutLeadFrames:options.directorCutLeadFrames,
    });
    segments.push({...segment,id:shot.id,start:cursor,length:count,frameCount:count,_videoFrameCount:count,
      frameRate:24,durationSec:count/24,continuityFromPrev:carry});
    cursor+=count;
  }
  // The native exporter pads mixed resolutions. Refine FL2VA to the same canvas as R2V.
  if (plan.shots.some(shot => shot.endAnchorNodeId)) {
    const refine = Object.values(graph).find(node => node.class_type === "MiniMaxH3DirectorRefine");
    if (refine) refine.inputs.skip_fl2v = false;
  }
  const director=graph["12"].inputs;
  const timeline=JSON.parse(director.timeline_data);
  Object.assign(timeline,{segments,totalFrames:cursor,durationSec:cursor/24,runSelectEnabled:false,runSelection:[]});
  Object.assign(timeline.batchWorkspaces.mixed,{segments:structuredClone(segments),runSelectEnabled:false,runSelection:[]});
  Object.assign(timeline.output,{continuityEnabled:true,continuityOverlapFrames:directorOverlapFrames,continuityMode:"guide",continuityKeepTail:false,exportMode:"all"});
  const key=createHash("sha256").update(request.extra?.idempotencyKey || randomUUID()).digest("hex").slice(0,32);
  Object.assign(director,{global_prompt:"",seed:plan.rootSeed,total_frames:cursor,cache_name:"mujiang-"+key,timeline_data:JSON.stringify(timeline)});
  if (graph.pinned) graph.remainder.inputs.length = cursor - 1;
  await addTimeJumpCards(graph,plan,info,upload);
  return {graph,outputs:["7"]};
}
