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