import { test } from "node:test";
import assert from "node:assert/strict";
import { anchorSources, anchorWarnings } from "./anchor-review";
import { createCanvasNode,createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType } from "@/types/canvas";

test("90 度边界、无法判断的角度、换装和场景色带差异分别提示",()=>{
    assert.deepEqual(anchorWarnings({angleDegrees:85,wardrobe:"",location:""}),[]);
    const warnings=anchorWarnings({angleDegrees:90,wardrobe:"白衬衫变成绿马甲",location:"红黄色带变绿"});
    assert.equal(warnings.length,3);
    assert.match(warnings[0],/同向视角/);
    assert.match(anchorWarnings({angleDegrees:null,wardrobe:"",location:""})[0],/无法判断/);
});
test("准备锚点时沿用本镜角色、服装，并读取前镜场景和实拍片段",()=>{
    const make=(id:string,type:CanvasNodeType)=>({...createCanvasNode(type,{x:0,y:0},{storageKey:"resource:"+id}),id});
    const nodes=["role","costume","interior","outside"].map(id=>make(id,CanvasNodeType.Image));
    nodes.push(make("prior",CanvasNodeType.Video));
    const previous=createStoryboardRow(1,{videoNodeId:"prior",assetBindings:[{nodeId:"interior",role:"environment",priority:90}]});
    const row=createStoryboardRow(2,{assetBindings:[{nodeId:"outside",role:"environment",priority:90},{nodeId:"role",role:"character",priority:100},{nodeId:"costume",role:"wardrobe",priority:80}]});
    const refs=anchorSources(row,previous,nodes);
    assert.equal(refs.previousVideo?.id,"prior");
    assert.deepEqual(refs.characters.map(n=>n.id),["role","costume"]);
    assert.deepEqual(refs.interior.map(n=>n.id),["interior"]);
});

test("cuts never reuse the preceding set or its opening frame", () => {
    const image = (id:string) => ({...createCanvasNode(CanvasNodeType.Image,{x:0,y:0},{storageKey:"resource:"+id}),id});
    const prior = createStoryboardRow(1,{imageNodeId:"old-opening",endAnchorNodeId:"old-end",assetBindings:[{role:"environment",nodeId:"old-set",priority:90}]});
    const nodes = ["old-opening","old-end","old-set","new-opening"].map(image);
    const row = createStoryboardRow(2,{transition:"location_change",imageNodeId:"new-opening"});
    assert.equal(anchorSources(row,prior,nodes).opening?.id,"new-opening");
    assert.deepEqual(anchorSources(row,prior,nodes).interior,[]);
    assert.equal(anchorSources(row,prior,nodes).previousStill,undefined);
    assert.equal(anchorSources({...row,transition:"continuous"},prior,nodes).previousStill?.id,"old-end");
});
