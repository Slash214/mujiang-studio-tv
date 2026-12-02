import { expect, test } from "bun:test";
import { createCanvasNode } from "../src/lib/canvas/canvas-project-domain";
import { angleImageOptionGroups } from "../src/mujiang/storyboard/sub-shots";
import { SCENE_PACK_ANGLES, scenePackPrompt } from "../src/mujiang/scene-pack/angles";
import { masterMembership, submitScenePack } from "../src/mujiang/scene-pack/submit";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

const master = createCanvasNode(CanvasNodeType.Image, {x:0,y:0}, {storageKey:"resource:master"});
const plan = {model:"local-edit", angles:SCENE_PACK_ANGLES.filter(angle=>angle.defaultOn)
    .map(angle=>({...angle,prompt:scenePackPrompt(angle.prompt,"白墙红门")}))};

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
