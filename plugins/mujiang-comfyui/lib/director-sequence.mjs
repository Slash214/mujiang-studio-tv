import cameraPills from "../camera-pills/catalog.json" with {type:"json"};
import {readFile} from "node:fs/promises";
import {createHash, randomUUID} from "node:crypto";
import {prepareAllround} from "./allround.mjs";

export async function prepareDirectorSequence(request, info, upload, signal) {
  const options = request.providerOptions["mujiang-comfyui"];
  const plan = options.timeline;
  if (plan.version !== 2 || plan.fps !== 24 || !Number.isSafeInteger(plan.rootSeed) || plan.rootSeed < 0 ||
      !Array.isArray(plan.shots) || plan.shots.length < 2 || plan.shots.length > 4)
    throw new Error("Director 连续段需要 2 至 4 个分镜、24 fps 和有效种子");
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
    const prepared = await prepareAllround({...request,prompt:shot.prompt,images:refs,
      providerOptions:{"mujiang-comfyui":{...options, pictureNodeIds:ids,firstPanelNodeIds:plan.firstPanelNodeIds}}},
      info,async (ref,name) => {
        if (!cache.has(ref.id)) cache.set(ref.id,await upload(ref,name+"-"+cache.size));
        return cache.get(ref.id);
      },signal);
    // The single-shot wrapper pins an explicit first image after decoding. In multi-shot mode
    // Director itself owns that guide; postprocessing the entire export would truncate it.
    if (!graph) {
      graph = prepared.graph;
      if (graph.pinned) {
        const video = graph[graph["7"].inputs.video[0]];
        video.inputs.images = graph.remainder.inputs.image;
        delete graph.pinned; delete graph.remainder; delete graph.opening_scale; delete graph.opening;
      }
    }
    const segment=JSON.parse(prepared.graph["12"].inputs.timeline_data).segments[0];
    if (shot.cameraPill) {
      const pill=cameraPills.find(p=>p.id===shot.cameraPill);
      if(!pill) throw new Error("未知运镜参考视频，请重新选择");
      if(!cache.has(pill.file)) {
        const bytes=await readFile(new URL("../camera-pills/"+pill.file,import.meta.url));
        cache.set(pill.file,await upload({id:pill.file,dataUrl:"data:video/mp4;base64,"+bytes.toString("base64")},"mujiang-"+pill.id));
      }
      const filename=cache.get(pill.file).annotated;
      segment.refVideos=[{index:0,videoFile:filename,fileName:filename,type:"input"}];
      segment.prompt+="\nUse <Video 1> for camera placement, motion, shot size, timing and blocking only. Replace every capsule with its corresponding person, never depict capsules or stripes. Rebuild the entire gray set from the scene pictures.";
    }
    const carry=index>0 && !["time_jump","location_change"].includes(shot.transition);
    segments.push({...segment,id:shot.id,start:cursor,length:count,frameCount:count,_videoFrameCount:count,
      frameRate:24,durationSec:count/24,continuityFromPrev:carry});
    cursor+=count;
  }
  const director=graph["12"].inputs;
  const timeline=JSON.parse(director.timeline_data);
  Object.assign(timeline,{segments,totalFrames:cursor,durationSec:cursor/24,runSelectEnabled:false,runSelection:[]});
  Object.assign(timeline.batchWorkspaces.mixed,{segments:structuredClone(segments),runSelectEnabled:false,runSelection:[]});
  Object.assign(timeline.output,{continuityEnabled:true,continuityOverlapFrames:22,continuityMode:"guide",continuityKeepTail:false,exportMode:"all"});
  const key=createHash("sha256").update(request.extra?.idempotencyKey || randomUUID()).digest("hex").slice(0,32);
  Object.assign(director,{global_prompt:"",seed:plan.rootSeed,total_frames:cursor,cache_name:"mujiang-"+key,timeline_data:JSON.stringify(timeline)});
  return {graph,outputs:["7"]};
}
