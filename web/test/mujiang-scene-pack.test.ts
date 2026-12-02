import { expect, test } from "bun:test";
import { createCanvasNode } from "../src/lib/canvas/canvas-project-domain";
import { angleImageOptionGroups } from "../src/mujiang/storyboard/sub-shots";
import { SCENE_PACK_ANGLES, scenePackPrompt } from "../src/mujiang/scene-pack/angles";
import { masterMembership, sceneViewMetadata, submitScenePack } from "../src/mujiang/scene-pack/submit";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

const master = createCanvasNode(CanvasNodeType.Image, {x:0,y:0}, {storageKey:"resource:master"});
const plan = {model:"local-edit", angles:SCENE_PACK_ANGLES.filter(angle=>angle.defaultOn)
    .map(angle=>({...angle,prompt:scenePackPrompt(angle.prompt,"白墙红门")}))};

test("四张方位结果与母版共享包号，方向和原有机位读取一致",()=>{
    const pack=masterMembership(master);
    const tagged={...master,metadata:{...master.metadata,scenePack:pack}};
    expect(masterMembership(tagged).packId).toBe(pack.packId);
    const directions=["reverse","left","right","overhead"] as const;
    const results=directions.map(view=>sceneViewMetadata(master.id,pack.packId,view));
    expect(results.map(r=>[r.scenePack.label,r.scenePack.direction])).toEqual([["反打","S"],["左侧","W"],["右侧","E"],["俯视","top"]]);
    results.forEach((result,i)=>expect(result).toMatchObject({sceneMasterId:master.id,sceneDirection:directions[i],scenePack:{role:"angle",packId:pack.packId}}));
});

test("confirmed angles keep the master, camera instructions and one selectable group", async () => {
    const nodes: CanvasNodeData[] = [];
    const pack = await submitScenePack(master,plan,{
        tagMaster:(_,scenePack)=>nodes.push({...master,metadata:{...master.metadata,scenePack}}),
        generate:async (source,payload)=>{
            expect(source.id).toBe(master.id);
            expect(payload.generationConfig).toEqual({count:"1",model:"local-edit"});
            expect(payload.prompt).toContain("白墙红门");
            expect(payload.nodeMetadata).toMatchObject({sceneMasterId:master.id});
            nodes.push({...source,id:payload.title,title:payload.title,metadata:{...payload.nodeMetadata,storageKey:"resource:"+nodes.length}});
            return true;
        },
    });
    expect(nodes.slice(1).map(node=>node.metadata)).toMatchObject([{sceneDirection:"reverse"},{sceneDirection:"left"},{sceneDirection:"overhead"}]);
    expect(masterMembership(nodes[0])).toEqual(pack);
    const groups=angleImageOptionGroups(nodes);
    expect(groups).toHaveLength(1);
    expect(groups[0].options.map(option=>option.value)).toEqual(nodes.map(node=>node.id));
});

test("a cancelled angle stops the remaining confirmations from submitting",async ()=>{
    let count=0;
    await submitScenePack(master,plan,{tagMaster:()=>{},generate:async()=>{count++;return false;}});
    expect(count).toBe(1);
});

test("exterior reverse shots require the interior and preserve both references only on that view",async()=>{
    const outside={...master,title:"店外",id:"outside"};
    const inside={...master,title:"店内",id:"inside"};
    const calls:string[][]=[];
    const deps:Parameters<typeof submitScenePack>[2]={
        tagMaster:()=>{},generate:async(source,payload)=>{
            calls.push([source.id,...(payload.sceneReference ? [payload.sceneReference.id] : [])]);
            if(payload.sceneReference){
                expect(payload.nodeMetadata.sceneInteriorId).toBe(inside.id);
                expect(payload.prompt).toContain("Picture 2");
            }
            return true;
        }
    };
    await expect(submitScenePack(outside,plan,deps)).rejects.toThrow("请指定");
    expect(calls).toHaveLength(0);
    await submitScenePack(outside,{...plan,interior:inside},deps);
    expect(calls).toEqual([["outside","inside"],["outside"],["outside"]]);
});
