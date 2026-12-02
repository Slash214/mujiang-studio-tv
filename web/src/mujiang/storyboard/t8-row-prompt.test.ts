import assert from "node:assert/strict";
import { test } from "node:test";
import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType } from "@/types/canvas";
import { compiledT8Row, suggestsEndAnchor, t8RowInput } from "./t8-row-prompt";

function fixture() {
    const image = (id:string,title:string) => ({...createCanvasNode(CanvasNodeType.Image,{x:0,y:0},{storageKey:"resource:"+id}),id,title});
    const character = image("single","Ash");
    const sheet = image("sheet","Ash_四视图");
    sheet.metadata={...sheet.metadata,characterSheetSourceId:character.id,characterTraits:{clothing:"yellow raincoat"}};
    const scene = image("counter","shop counter");
    const row = createStoryboardRow(1,{videoMotionPrompt:"She walks to the counter.",durationSeconds:15,
        assetBindings:[{nodeId:sheet.id,role:"character",priority:100},{nodeId:character.id,role:"character",priority:90},{nodeId:scene.id,role:"environment",priority:80}]});
    const script = createCanvasNode(CanvasNodeType.Script,{x:0,y:0},{storyboard:{rows:[row],visibleColumns:[],referenceNodeIds:[]}});
    const style = createCanvasNode(CanvasNodeType.Text,{x:0,y:0},{workflowKind:"styleboard",content:"Cool modern lighting"});
    return {row,script,nodes:[script,character,sheet,scene,style]};
}

test("缺角度时提示在母版的图片工具打开场景包",async()=>{
    const {row,script,nodes}=fixture();
    const {input}=t8RowInput({...row,camera:"从左侧"},script,nodes,[]);
    await assert.rejects(compiledT8Row(input), /当前机位缺少场景角度图，请在场景母版图选择「图片工具 → 场景包」：shop counter · 左侧/);
});

test("preview and generation share fresh source, picture order, style and persisted edits",async()=>{
    const {row,script,nodes}=fixture();
    const prepare=(data= row,continuing=false)=>t8RowInput(data,script,nodes,[],undefined,{continuing});
    const initial=prepare();
    assert.deepEqual(initial.referenceIds,["single","counter"]);
    assert.equal(initial.input.subjects[0].retention,"yellow raincoat");
    assert.equal(initial.input.style,"Cool modern lighting");
    const urban = t8RowInput(row,script,nodes,[],{stylePresetId:"urban-live-action"}).input.style;
    const period = t8RowInput(row,script,nodes,[],{stylePresetId:"period-live-action"}).input.style;
    assert.ok(urban && period && urban !== period && urban !== initial.input.style);
    const automatic=await compiledT8Row(initial.input);
    assert.match(automatic.prompt,/No voices/);
    assert.match(automatic.prompt,/yellow raincoat/);
    assert.match(automatic.warning,/动作不足/);
    const changed={...row,videoMotionPrompt:"She opens the till.",dialogue:"Ash: 谢谢。"};
    assert.match((await compiledT8Row(prepare(changed,true).input)).prompt,/opens the till/);
    assert.match((await compiledT8Row(prepare(changed,true).input)).prompt,/谢谢。/);
    const manual={...changed,t8PromptOverride:"My manually edited shot."};
    const reloaded=JSON.parse(JSON.stringify(manual));
    assert.equal((await compiledT8Row(prepare(reloaded).input)).prompt,manual.t8PromptOverride);
    assert.match((await compiledT8Row(prepare(reloaded,true).input)).prompt,/Continuing directly from the previous moment\.[\s\S]*My manually edited shot/);
});

test("建议过门跟拍补结尾图，并只在连续段编译时使用它",()=>{
    const {row,script,nodes}=fixture();
    const exit={...row,motion:"阿哲推门走到屋檐下",endAnchorNodeId:"counter"};
    assert.equal(suggestsEndAnchor(exit),true);
    assert.equal(suggestsEndAnchor({...exit,transition:"time_jump"}),false);
    assert.equal(suggestsEndAnchor({...row,motion:"小满站在收银台后"}),false);
    assert.ok(t8RowInput(exit,script,nodes,[],undefined,{useEndAnchor:true}).input.endAnchor);
    assert.equal(t8RowInput(exit,script,nodes,[]).input.endAnchor,undefined);
});
test("cut angles precede subjects, reuse image slots and retain exact speech and row clock",async()=>{
    const {row,script,nodes}=fixture();
    const angle=(id:string)=>({...createCanvasNode(CanvasNodeType.Image,{x:0,y:0},{storageKey:"resource:"+id}),id});
    const images=[...nodes,angle("left"),angle("roof"),angle("opening")];
    const cuts=[{id:"a",startSec:0,shotSize:"WS",camera:"left",action:"Raise the hammer.",angleRefNodeId:"roof"},
        {id:"b",startSec:2.125,shotSize:"CU",camera:"right",action:"Open the gate.",angleRefNodeId:"left",refs:[{nodeId:"counter",role:"environment" as const}]},
        {id:"c",startSec:3.55,shotSize:"MS",camera:"return",action:"Exit.",angleRefNodeId:"roof"}];
    const authored={...row,subShots:cuts,dialogue:"Ash: 到了 00:02.125。",continuity:{start:"Hand on hammer",end:"Hammer on sill"}};
    const r=t8RowInput(authored,script,images,[],undefined,{firstFrameId:"opening"});
    assert.deepEqual(r.referenceIds.slice(0,2),["roof","left"]);
    assert.equal(r.referenceIds.filter(id=>id==="roof").length,1);
    const result=await compiledT8Row(r.input);
    assert.match(result.prompt,/Blocking: Start: Hand on hammer; End: Hammer on sill/);
    assert.match(result.prompt,/\[Shot 2\] At 00:02\.125, the camera cuts to CU/);
    assert.match(result.prompt,/<Picture 2> is the camera angle for \[Shot 3\]/);
    assert.match(result.prompt,/<Picture 3> is the camera angle for \[Shot 2\]/);
    assert.match(result.prompt,/<d>\[Chinese\] 到了 00:02\.125。<\/d>/);
    assert.doesNotMatch(result.prompt,/no cuts|walks to the counter/i);
    assert.equal(result.endLedger,"Hammer on sill");
    const unavailable=t8RowInput(authored,script,nodes,[]).input;
    await assert.rejects(compiledT8Row(unavailable),/图片不可用/);
    const more=Array.from({length:10},(_,i)=>angle("a"+i));
    const tooMany=t8RowInput({...row,subShots:more.map((n,i)=>({...cuts[0],id:n.id,startSec:i,angleRefNodeId:n.id}))},script,[...nodes,...more],[]);
    await assert.rejects(compiledT8Row(tooMany.input),/最多 9/);
});
