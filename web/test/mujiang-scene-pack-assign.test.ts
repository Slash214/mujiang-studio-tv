import { expect, test } from "bun:test";
import { createCanvasNode } from "../src/lib/canvas/canvas-project-domain";
import { angleImageOptionGroups } from "../src/mujiang/storyboard/sub-shots";
import { applyScenePackAssignment, guessScenePackDirection, scenePackAssignCandidates, scenePackMoves } from "../src/mujiang/scene-pack/assign";
import { masterMembership, sceneViewMetadata } from "../src/mujiang/scene-pack/submit";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

const image = (title: string, metadata: CanvasNodeData["metadata"] = {}) =>
    ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:" + title, ...metadata }), title });

test("归入已有图：母版没有包号时先建包，已有图写入与生成页签相同格式的元数据", () => {
    const master = image("场景_石板街");
    const window = image("场景包_窗边");
    const overhead = image("场景包_俯视");
    const next = applyScenePackAssignment(master, [master, window, overhead], [
        { nodeId: window.id, label: "窗边" },
        { nodeId: overhead.id, label: "俯视", direction: "top" },
    ]);
    const pack = next[0].metadata?.scenePack;
    expect(pack).toMatchObject({ role: "master", label: "场景_石板街" });
    expect(next[1].metadata).toMatchObject({ sceneMasterId: master.id, scenePack: { packId: pack!.packId, role: "angle", label: "窗边" } });
    expect(next[1].metadata?.sceneDirection).toBeUndefined();
    // 方向图与「参考室内图出方位」生成的俯视图元数据完全一致。
    const { storageKey: _, ...overheadMeta } = next[2].metadata!;
    expect(overheadMeta).toMatchObject(sceneViewMetadata(master.id, pack!.packId, "overhead"));
    expect(angleImageOptionGroups(next)[0].options.map(option => option.value)).toEqual(next.map(node => node.id));
});

test("母版已有包号时沿用；已属别的包的图列入移动提示，本包与无归属的图不提示", () => {
    const master = image("场景_石板街");
    const tagged = { ...master, metadata: { ...master.metadata, scenePack: masterMembership(master) } };
    const otherMaster = image("场景_铁匠铺内");
    const otherPack = masterMembership(otherMaster);
    const other = { ...otherMaster, metadata: { ...otherMaster.metadata, scenePack: otherPack } };
    const stolen = image("铁匠铺_反打", { sceneMasterId: other.id, scenePack: { packId: otherPack.packId, role: "angle", label: "反打", direction: "S" } });
    const own = image("石板街_左侧", sceneViewMetadata(master.id, tagged.metadata.scenePack.packId, "left"));
    const free = image("场景包_街尽头回看");
    const nodes = [tagged, other, stolen, own, free];
    expect(scenePackAssignCandidates(tagged, nodes).map(node => node.title)).toEqual(["铁匠铺_反打", "石板街_左侧", "场景包_街尽头回看"]);
    const picks = [stolen, own, free].map(node => ({ nodeId: node.id, label: node.title }));
    expect(scenePackMoves(tagged, nodes, picks)).toEqual([{ nodeId: stolen.id, title: "铁匠铺_反打", from: "场景_铁匠铺内" }]);
    const next = applyScenePackAssignment(tagged, nodes, picks.slice(0, 1));
    expect(next[0].metadata?.scenePack).toEqual(tagged.metadata.scenePack);
    expect(next[2].metadata).toMatchObject({ sceneMasterId: master.id, scenePack: { packId: tagged.metadata.scenePack.packId, role: "angle" } });
});

test("按图名猜默认方向", () => {
    expect(["场景包_俯视", "场景包_街尽头回看", "左侧机位", "窗外街景"].map(guessScenePackDirection)).toEqual(["top", "S", "W", undefined]);
});
