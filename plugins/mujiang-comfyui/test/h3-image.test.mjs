import test from "node:test";
import assert from "node:assert/strict";
import {prepareH3Image} from "../lib/h3-image.mjs";
import {models,submit,query} from "../provider.mjs";

const info = Object.fromEntries(["UNETLoader","CLIPLoader","VAELoader","MiniMaxH3ImageConditioning","ConditioningZeroOut","KSampler","VAEDecode","SaveImage","LoadImage"].map(type=>[type,{}]));
const t2i = "h3-image-t2i", edit="h3-image-edit";
const fakeUpload = async (_,name) => ({annotated:"mujiang/"+name+".png"});

test("H3 template preserves optimized model stack with fixed six-step sampling and all three dimensions",async()=>{
  for (const [input,width,height] of [[undefined,2560,1440],["9:16",1440,2560],["2688×1536",2688,1536]]) {
    const {graph,outputs}=await prepareH3Image({model:t2i,prompt:"人物",aspectRatio:input,providerOptions:{"mujiang-comfyui":{seed:0,steps:20,cfg:3.5}}},info,fakeUpload);
    assert.equal(graph["1"].inputs.unet_name,"minimax_h3_image_pruned_int8_convrot.safetensors");
    assert.equal(graph["2"].inputs.clip_name,"qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors");
    assert.equal(graph["3"].inputs.vae_name,"minimax_h3_image_vae_fp16.safetensors");
    assert.deepEqual([graph["5"].inputs.width,graph["5"].inputs.height],[width,height]);
    const {steps,cfg,seed,sampler_name,scheduler}=graph["7"].inputs;
    assert.deepEqual({steps,cfg,seed,sampler_name,scheduler},{steps:6,cfg:1,seed:0,sampler_name:"euler",scheduler:"simple"});
    assert.ok(!JSON.stringify(graph).includes("qwen3.5_9b"));
    assert.deepEqual(outputs,["9"]);
  }
});

test("H3 edit binds each uploaded file in order, tags prompts and switches reference latent only on request",async()=>{
  for (const count of [1,2,6]) for (const anchor of [undefined,true]) {
    const {graph}=await prepareH3Image({model:edit,prompt:`把图${count}的人物放入街景`,images:Array(count).fill({}),
      extra:{idempotencyKey:"sample"},providerOptions:{"mujiang-comfyui":{anchor_layout:anchor}}},info,fakeUpload);
    const cond=graph["5"].inputs;
    assert.equal(Object.hasOwn(cond,"vae"),anchor===true);
    assert.deepEqual(graph["8"].inputs.vae,["3",0]);
    assert.equal(Object.values(graph).filter(n=>n.class_type==="LoadImage").length,count);
    for(let i=1;i<=count;i++) {
      assert.deepEqual(cond["images.image_"+i],[String(10+i),0]);
      assert.equal(graph[String(10+i)].inputs.image,`mujiang/sample-h3-picture-${i}.png`);
      assert.ok(cond.prompt.includes("<Picture "+i+">"));
    }
  }
});

test("invalid edit slots, out-of-range Picture tags and missing nodes are rejected before upload",async()=>{
  for (const [request,available] of [
    [{model:edit,images:[]},info],[{model:edit,images:Array(7).fill({})},info],
    [{model:t2i,images:[{}]},info],[{model:edit,images:[{}],prompt:"ref <Picture 2>"},info],
    [{model:edit,images:[{}]},{}],[{model:edit,images:[{role:"mask"}]},info],
  ]) await assert.rejects(prepareH3Image({prompt:"scene",...request},available,()=>assert.fail("unexpected upload")));
});

test("image submit and history retrieve only declared final output of the expected kind",async t=>{
  const ctx={config:{baseUrl:"http://local.test",workflows:[{workflowId:t2i}]}};
  let payload;
  const request={capability:"image",model:t2i,prompt:"门厅"};
  t.mock.method(globalThis,"fetch",async(url,init)=>{
    switch(new URL(url).pathname){
      case "/api/object_info":return Response.json(info);
      case "/api/prompt":payload=JSON.parse(init.body);return Response.json({prompt_id:"job"});
      case "/api/history/job":return Response.json({job:{status:{completed:true},prompt:[null,null,payload.prompt,payload.extra_data],
        outputs:{9:{images:[{filename:"frame.png",subfolder:"mujiang",type:"output"},{filename:"temp.png",type:"temp"}],videos:[{filename:"leak.mp4"}]},8:{images:[{filename:"preview.png"}]}}}});
      default:throw Error(url);
    }
  });
  assert.equal((await models(ctx))[0].capability,"image");
  assert.deepEqual(await submit(request,ctx),{taskId:"job",status:"pending"});
  const result=(await query("job",request,ctx)).result;
  assert.equal(result.videos.length,0);
  assert.deepEqual(result.images.map(item=>item.name),["frame.png"]);
  assert.equal(new URL(result.images[0].url).pathname,"/api/view");
});

test("legacy video workflow history containing only a preview cannot complete as a video",async t=>{
  t.mock.method(globalThis,"fetch",()=>Response.json({job:{outputs:{9:{images:[{filename:"preview.png"}]}}}}));
  assert.equal((await query("job",{}, {config:{baseUrl:"http://local.test"}})).status,"failed");
});
