import { it } from "node:test";
import assert from "node:assert/strict";
import { createCanvasNode, createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType as T } from "@/types/canvas";
import { resolveT8References } from "./t8-references";
import { recordCharacterTraits, traitsFromPrompt } from "./traits";

const original = { ...createCanvasNode(T.Image, {x:0,y:0}, {storageKey:"resource:o"}), id:"o", title:"角色_萧然" };
const template = "穿着{服装}。标志物是{标志物}。脚穿{鞋}。";
const prompt = "穿着深蓝色夹克。标志物是旧表。脚穿短靴。";
const card = { ...createCanvasNode(T.Image,{x:0,y:0},{storageKey:"resource:c",characterSheetSourceId:"o",characterSheetTemplate:template}), id:"c",title:"萧然_四视图" };
const row = createStoryboardRow(1,{characters:[{characterName:"萧然",characterImageNodeId:"c"}]});
it("补全角色卡提示词后在角色和卡片都保存服装、标志物与鞋", () => {
    const updated = recordCharacterTraits([original, card],"c",prompt);
    const traits = {clothing:"深蓝色夹克",distinguishingMark:"旧表",shoes:"短靴"};
    for (const n of updated) assert.deepEqual(n.metadata?.characterTraits,traits);
    assert.deepEqual(traitsFromPrompt(template, template),{});
    const refs = resolveT8References(row, updated, ["c","o","c"]);
    assert.deepEqual(refs.images,[{nodeId:"o",originalNodeId:"c"}]);
    assert.equal(refs.characters.length,1);
    assert.deepEqual(refs.characters[0],{name:"萧然",nodeId:"o",description:undefined,...traits});
});
it("旧资产的角色·姓名·全身图标题映射到台词说话人", () => {
    const legacy = {...original,title:"角色·小满·全身图"};
    const shot = createStoryboardRow(1,{characters:[{characterName:"小满"}]});
    assert.deepEqual(resolveT8References(shot,[legacy],[legacy.id]).characters,[
        {name:"小满",nodeId:legacy.id,description:undefined},
    ]);
});
it("原图失效或旧卡只有名称时只取首格，保留场景的独立连接", () => {
    const scene = { ...original,id:"scene",title:"场景_店外" };
    const legacy = {...card,metadata:{storageKey:"resource:c"}};
    const refs = resolveT8References(row,[scene,legacy],["scene","c"]);
    assert.deepEqual(refs.images,[{nodeId:"scene",originalNodeId:"scene"},{nodeId:"c",originalNodeId:"c",firstPanel:true}]);
    assert.equal(refs.characters[0].name,"萧然");
    assert.equal(resolveT8References(row,[{...original,metadata:{}},card],["c"]).images[0].firstPanel,true);
});
