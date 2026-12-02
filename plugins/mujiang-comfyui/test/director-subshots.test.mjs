import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {prepareDirectorSequence} from "../lib/director-sequence.mjs";
import {compileT8Prompt,parseDirectorReply} from "../lib/t8-prompt.mjs";

const input = {
  row:{durationSeconds:8,dialogue:"Lin: 时钟是 00:02.125。"},
  subjects:[{name:"wide",role:"environment"},{name:"door",role:"environment"},{name:"Lin",role:"character"}],
  subShots:[{startSec:0,shotSize:"WS",camera:"eye level",action:"approach",angle:1},
    {startSec:2.125,shotSize:"CU",camera:"side",action:"open",angle:2,refs:[3]}],
  continuity:{start:"at the hearth",end:"outside the gate"},
};
test("Director graph uses each segment's real angle files, calibrated authored cuts and byte-exact dialogue",async()=>{
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale"].map(t=>[t,{}]));
  const fallback=compileT8Prompt(input).prompt;
  const reply={prompt:fallback,endLedger:"end",cutDescriptions:["WS: approach the hearth","CU: open the gate"]};
  const compiled=parseDirectorReply(JSON.stringify(reply),input);
  assert.equal(compiled.endLedger,input.continuity.end);
  assert.throws(()=>parseDirectorReply(JSON.stringify({...reply,cutDescriptions:[]}),input),/逐刀/);
  assert.throws(()=>parseDirectorReply(JSON.stringify({...reply,prompt:fallback.replace("时钟是","现在是")}),input),/台词/);
  const shots=[["wide","door","Lin"],["door","wide","Lin"]].map((referenceNodeIds,i)=>({id:"s"+i,frames:192,
    referenceNodeIds,prompt:compiled.prompt}));
  const request={images:["Lin","door","wide"].map(id=>({id})),providerOptions:{"mujiang-comfyui":{timeline:{version:2,fps:24,rootSeed:10,shots}}}};
  const {graph}=await prepareDirectorSequence(request,info,async ref=>({annotated:ref.id+".png"}));
  const timeline=JSON.parse(graph["12"].inputs.timeline_data);
  for (const [i,segment] of timeline.segments.entries()) {
    assert.deepEqual(segment.refs.map(ref=>ref.imageFile),shots[i].referenceNodeIds.map(id=>id+".png"));
    assert.match(segment.prompt,/<Picture 1> is the camera angle for \[Shot 1\]/);
    assert.match(segment.prompt,/<Picture 2> is the camera angle for \[Shot 2\]/);
    assert.match(segment.prompt,/Start: at the hearth; End: outside the gate/);
    assert.match(segment.prompt,/<d>\[Chinese\] 时钟是 00:02\.125。<\/d>/);
    assert.doesNotMatch(segment.prompt,/unbroken camera take|no cuts/i);
  }
  assert.match(timeline.segments[0].prompt,/\[Shot 2\] At 00:02\.125, the camera cuts to CU/);
  assert.match(timeline.segments[1].prompt,/\[Shot 2\] At 00:03\.542, the camera cuts to CU/);
});
