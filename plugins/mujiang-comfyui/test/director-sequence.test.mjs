import {addTimeJumpCards} from "../lib/time-jump.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {submit} from "../provider.mjs";
import {prepareAllround} from "../lib/allround.mjs";
import {prepareDirectorSequence} from "../lib/director-sequence.mjs";

test("Director renders ordered segments in one graph with native 22-frame guides and exact delivery length", async () => {
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale"].map(type=>[type,{}]));
  const row=(id,referenceNodeIds,transition)=>({id,referenceNodeIds,transition,frames:192,prompt:"[Shot 2] At 00:03.000, "+id});
  const shots=[row("one",["a","b"]),row("two",["b","a"]),row("three",["b"],"time_jump")];
  const uploads=[];
  const result=await prepareDirectorSequence({images:["a","b"].map(id=>({id})),extra:{idempotencyKey:"test"},
    providerOptions:{"mujiang-comfyui":{timeline:{version:2,fps:24,rootSeed:1234,shots}}}},info,
    async ref=>{uploads.push(ref.id);return {annotated:ref.id+".png"};});
  const tail=await prepareDirectorSequence({images:[{id:"b"}],providerOptions:{"mujiang-comfyui":{
    timeline:{version:2,fps:24,rootSeed:1234,shots:[shots[2]]}}}},info,async ref=>({annotated:ref.id+".png"}));
  const tailTimeline=JSON.parse(tail.graph["12"].inputs.timeline_data);
  assert.equal(tailTimeline.segments.length,1);
  assert.equal(tailTimeline.segments[0].continuityFromPrev,false);
  assert.equal(tail.graph["12"].inputs.total_frames,192);
  const director=result.graph["12"].inputs;
  const timeline=JSON.parse(director.timeline_data);
  assert.deepEqual(uploads,["a","b"]);
  assert.equal(director.seed,1234);
  assert.equal(director.total_frames,576);
  assert.equal(timeline.output.continuityOverlapFrames,22);
  assert.equal(timeline.output.continuityKeepTail,false);
  assert.deepEqual(timeline.segments.map(s=>s.continuityFromPrev),[false,true,false]);
  assert.deepEqual(timeline.segments.map(s=>s.prompt.match(/At (\d\d:\d\d\.\d{3})/)[1]),["00:03.000","00:03.917","00:03.000"]);
  assert.deepEqual(timeline.segments[1].refs.map(r=>r.imageFile),["b.png","a.png"]);
  assert.deepEqual(timeline.batchWorkspaces.mixed.segments,timeline.segments);
  assert.deepEqual(result.outputs,["7"]);
});
test("reference-motion video reaches both single and mixed Director segments, including a lone opening image",async()=>{
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale","ImageBatch","LoadImage","ImageFromBatch"].map(type=>[type,{}]));
  const uploads=[];
  const upload=async (ref,name)=>{uploads.push(ref);return {annotated:name+(ref.dataUrl?.startsWith("data:video/mp4")?".mp4":".png")}};
  const ns={pictureNodeIds:["frame"],cameraPill:"CAM03",frames:124};
  const request={images:[{id:"frame",role:"first_frame"}],prompt:"walking",providerOptions:{"mujiang-comfyui":ns}};
  const shot=JSON.parse((await prepareAllround(request,info,upload)).graph["12"].inputs.timeline_data).segments[0];
  assert.equal(shot.taskType,"r2v");assert.match(shot.refVideos[0].videoFile,/CAM03.mp4$/);
  assert.equal(shot.refVideos[0].index,0);assert.match(shot.prompt,/<Video 1>/);
  uploads.length=0;
  const shots=[124,362].map((frames,i)=>({id:"s"+i,frames,prompt:"test",cameraPill:"CAM03",referenceNodeIds:["frame"]}));
  const sequence=await prepareDirectorSequence({...request,duration:20,providerOptions:{"mujiang-comfyui":{timeline:{version:2,rootSeed:7,fps:24,shots}}}},info,upload);
  const timeline=JSON.parse(sequence.graph["12"].inputs.timeline_data);
  assert.equal(timeline.totalFrames,486);
  assert.deepEqual(timeline.segments.map(s=>s.durationSec),[124/24,362/24]);
  assert.equal(uploads.filter(ref=>ref.dataUrl?.startsWith("data:video/mp4")).length,1);
  assert.equal(timeline.segments[0].refVideos[0].videoFile,timeline.segments[1].refVideos[0].videoFile);
});

test("repeated and concurrent Director submission finds the queued or completed native prompt",async t=>{
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale"].map(type=>[type,{}]));
  let item,posts=0,completed=false;
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    const path=new URL(url).pathname;
    if(path==="/api/queue")return Response.json({queue_running:item&&!completed?[item]:[]});
    if(path.startsWith("/api/history/"))return Response.json(item&&completed?{[item[1]]:{prompt:item}}:{});
    if(path==="/api/object_info")return Response.json(info);
    if(path==="/api/upload/image")return Response.json({name:"frame.png"});
    if(path==="/api/prompt"){const body=JSON.parse(init.body);posts++;item=[1,body.prompt_id,{},body.extra_data];return Response.json({prompt_id:body.prompt_id});}
    throw new Error("unexpected request "+path);
  });
  const model="全能 H3 · T8", ctx={config:{baseUrl:"http://localhost:8000",workflows:[{workflowId:model}]}};
  const request={model,images:[{id:"a",dataUrl:"data:image/png;base64,AA=="}],prompt:"test",extra:{idempotencyKey:"one"}};
  const [first,second]=await Promise.all([submit(request,ctx),submit(request,ctx)]);
  assert.equal(first.status,"pending"); assert.deepEqual(second,first);assert.deepEqual(await submit(request,ctx),first);
  completed=true;assert.deepEqual(await submit(request,ctx),first);assert.equal(posts,1);
});

test("time jumps insert a silent 48-frame title downstream; unrelated locations cut directly and saved plans replay",async()=>{
  const source={video:{class_type:"CreateVideo",inputs:{images:["scaled",0],audio:["sound",0]}},scaled:{inputs:{width:720,height:1280}},"7":{inputs:{video:["video",0]}}};
  const plan={timeJumpCards:true,shots:[{frames:124,transition:"time_jump"},{frames:141,transition:"location_change"},{frames:158,transition:"time_jump"},{frames:175,transition:"time_jump"}]};
  const info=Object.fromEntries(["ImageFromBatch","RepeatImageBatch","LoadImage","ConcatenateVideo","GetVideoComponents","CreateVideo","TrimAudioDuration","EmptyAudio"].map(type=>[type,{}]));
  const graph=structuredClone(source);
  await addTimeJumpCards(graph,plan,info,async(ref,name)=>{assert.match(name,/portrait$/);assert.match(ref.dataUrl,/^data:image\/png;base64,iVBOR/);return {annotated:"card.png"};});
  assert.deepEqual(Object.entries(graph.mj_cut.inputs).filter(([key])=>key.startsWith("videos.")).map(([,link])=>link[0]),["mj_part_0","mj_card","mj_part_2","mj_card","mj_part_4"]);
  assert.deepEqual(graph.mj_part_frames_2.inputs,{image:["scaled",0],batch_index:265,length:158});
  assert.equal(graph.mj_card_frames.inputs.amount,48);assert.equal(graph.mj_card_silence.inputs.duration,2);
  assert.equal(graph.mj_part_audio_4.inputs.start_index,423/24);
  const legacy=structuredClone(source);await addTimeJumpCards(legacy,{...plan,timeJumpCards:undefined},info,()=>assert.fail());assert.deepEqual(legacy,source);
});

test("end-only FL2VA continues the previous shot and shares its refinement canvas", async () => {
  const template = JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info = Object.fromEntries([...Object.values(template).map(n => n.class_type),"ImageScale"].map(type => [type,{}]));
  const prompt = "Follow through the door. No voices. No readable text.";
  const shots = ["1","2","3","4"].map(id => ({id,frames:124,prompt,referenceNodeIds:["role"]}));
  shots[3].endAnchorNodeId = "outside";
  const request = {images:[{id:"role"},{id:"outside"}],providerOptions:{"mujiang-comfyui":{timeline:{version:2,fps:24,rootSeed:42,shots}}}};
  const upload = async image => ({annotated:image.id+".png"});
  const {graph} = await prepareDirectorSequence(request,info,upload);
  const {segments} = JSON.parse(graph["12"].inputs.timeline_data);
  assert.ok(segments.slice(0,3).every(s => s.taskType === "r2v"));
  const tail = segments[3];
  assert.equal(tail.taskType,"fl2v");
  assert.equal(tail.continuityFromPrev,true);
  assert.deepEqual(tail.endImage,{index:1,imageFile:"outside.png",fileName:"outside.png",type:"input"});
  assert.equal(tail.startImage,null);
  assert.deepEqual(tail.refs,[]);
  assert.ok(tail.prompt.includes(prompt));
  assert.equal(tail.prompt.match(/No subtitles, captions/g).length,2);
  assert.equal(graph["18"].inputs.skip_fl2v,false);
  await assert.rejects(prepareDirectorSequence({...request,images:[{id:"role"}]},info,upload),/缺少结尾锚点图/);
});

test("a mixed timeline attaches dialogue only to the opening segment and pins the complete export", async () => {
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale","ImageBatch","LoadImage","ImageFromBatch"].map(type=>[type,{}]));
  const shots=["one","two"].map(id=>({id,frames:158,referenceNodeIds:["frame"],prompt:id}));
  const request={images:[{id:"frame"}],audios:[{id:"line",metadata:{durationMs:6583}}],
    providerOptions:{"mujiang-comfyui":{timeline:{version:2,fps:24,rootSeed:10,firstFrameNodeId:"frame",shots}}}};
  const {graph}=await prepareDirectorSequence(request,info,async ref=>({annotated:ref.id}));
  const timeline=JSON.parse(graph[12].inputs.timeline_data);
  assert.deepEqual(timeline.segments.map(s=>s.refAudios.map(a=>a.audioFile)),[["line"],[]]);
  assert.deepEqual(timeline.segments,timeline.batchWorkspaces.mixed.segments);
  assert.equal(graph.remainder.inputs.length,315);
  assert.equal(graph.opening.inputs.image,"frame");
  assert.equal(graph.dialogue,undefined);
});
