import {readFile} from "node:fs/promises";

// Insert authored cards downstream of the Director. Its references, raw frame
// offsets and 22-frame motion guides always describe generated footage only.
export async function addTimeJumpCards(graph,plan,info,upload) {
  if (plan.timeJumpCards !== true) return;
  let frame=0;
  const boundaries=[];
  for(const [i,shot] of plan.shots.entries()) {
    if (i>0 && shot.transition==="time_jump") boundaries.push(frame);
    frame+=shot.exportFrames ?? shot.frames;
  }
  if (!boundaries.length) return;
  const save=graph["7"].inputs;
  const source=graph[save.video[0]].inputs;
  const required=["ImageFromBatch","RepeatImageBatch","LoadImage","ConcatenateVideo","GetVideoComponents","CreateVideo",...(source.audio ? ["TrimAudioDuration","EmptyAudio"]:[])];
  const missing=required.filter(type=>!info[type]);
  if(missing.length) throw new Error("缺少时间跳跃字幕卡所需的 ComfyUI 节点："+missing.join("、"));
  const size=(graph.opening_scale ?? graph[source.images[0]]).inputs;
  const orientation=size.width<size.height?"portrait":"landscape";
  const bytes=await readFile(new URL("../workflows/time-jump-"+orientation+".png",import.meta.url));
  const {annotated}=await upload({id:"time-jump-"+orientation,dataUrl:"data:image/png;base64,"+bytes.toString("base64")},"mujiang-time-jump-"+orientation);
  const add=(id,type,inputs)=>{graph[id]={class_type:type,inputs}; return [id,0];};
  const still=add("mj_card_image","LoadImage",{image:annotated});
  const scaled=add("mj_card_size","ImageScale",{image:still,width:size.width,height:size.height,upscale_method:"lanczos",crop:"disabled"});
  const duplicate=add("mj_card_frames","RepeatImageBatch",{image:scaled,amount:48});
  const silence=source.audio && add("mj_card_silence","EmptyAudio",{duration:2,sample_rate:48000,channels:2});
  const card=add("mj_card","CreateVideo",{images:duplicate,fps:24,...(silence && {audio:silence})});
  const concat={codec:"auto"};
  let start=0, index=0;
  for (const end of [...boundaries,frame]) {
    const count=end-start;
    const images=add("mj_part_frames_"+index,"ImageFromBatch",{image:source.images,batch_index:start,length:count});
    const audio=source.audio && add("mj_part_audio_"+index,"TrimAudioDuration",{audio:source.audio,start_index:start/24,duration:count/24});
    concat["videos.video"+index]=add("mj_part_"+index,"CreateVideo",{images,fps:24,...(audio && {audio})});
    index++;
    if(end<frame) concat["videos.video"+index++]=card;
    start=end;
  }
  const sequence=add("mj_cut","ConcatenateVideo",concat);
  // Native packet concatenation rounds timestamps at every part boundary.
  // Join the input tensors once and encode a single exact 24-fps stream.
  const [joined]=add("mj_joined","GetVideoComponents",{video:sequence});
  save.video=add("mj_export","CreateVideo",{images:[joined,0],fps:24,...(source.audio && {audio:[joined,1]})});
}
