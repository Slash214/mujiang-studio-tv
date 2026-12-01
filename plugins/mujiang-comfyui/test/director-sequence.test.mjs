import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareDirectorSequence} from "../lib/director-sequence.mjs";

test("Director renders ordered segments in one graph with native 22-frame guides and exact delivery length", async () => {
  const template=JSON.parse(readFileSync(new URL("../workflows/h3-allround-t8.api.json",import.meta.url)));
  const info=Object.fromEntries([...Object.values(template).map(n=>n.class_type),"ImageScale"].map(type=>[type,{}]));
  const row=(id,referenceNodeIds,transition)=>({id,referenceNodeIds,transition,frames:192,prompt:id});
  const shots=[row("one",["a","b"]),row("two",["b","a"]),row("three",["b"],"time_jump")];
  const uploads=[];
  const result=await prepareDirectorSequence({images:["a","b"].map(id=>({id})),extra:{idempotencyKey:"test"},
    providerOptions:{"mujiang-comfyui":{timeline:{version:2,fps:24,rootSeed:1234,shots}}}},info,
    async ref=>{uploads.push(ref.id);return {annotated:ref.id+".png"};});
  const director=result.graph["12"].inputs;
  const timeline=JSON.parse(director.timeline_data);
  assert.deepEqual(uploads,["a","b"]);
  assert.equal(director.seed,1234);
  assert.equal(director.total_frames,576);
  assert.equal(timeline.output.continuityOverlapFrames,22);
  assert.equal(timeline.output.continuityKeepTail,false);
  assert.deepEqual(timeline.segments.map(s=>s.continuityFromPrev),[false,true,false]);
  assert.deepEqual(timeline.segments[1].refs.map(r=>r.imageFile),["b.png","a.png"]);
  assert.deepEqual(timeline.batchWorkspaces.mixed.segments,timeline.segments);
  assert.deepEqual(result.outputs,["7"]);
});