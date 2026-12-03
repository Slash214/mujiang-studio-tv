import { describe, expect, test } from "bun:test";

import "../src/lib/canvas/node-registry/definitions/index";
import { buildNodeGenerationContext } from "../src/components/canvas/canvas-node-generation";
import { attachStoryboardConnections, buildCanvasStoryboardExecutionPrompt, createCanvasNode, createStoryboardRow } from "../src/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasNodeData } from "../src/types/canvas";

describe("分镜拆分发给模型的要求（走查 #13、#21）", () => {
    const prompt = buildCanvasStoryboardExecutionPrompt({ preparedPrompt: "4 俯拍林恩，审讯官俯身的影子从画左爬上她的脸。" });

    test("角色列只收画面里看得到的人，影子和画外音写进画面描述", () => {
        expect(prompt).toContain("characters（本镜画面里看得到的角色名数组）");
        expect(prompt).toContain("只出现影子、倒影、画外声音或只被提到的角色不要列入");
    });

    test("发给图片和视频模型的三个字段要求正向描述，否定内容只进 negativePrompt", () => {
        expect(prompt).toContain("一律用正向描述");
        expect(prompt).toContain("不希望出现的内容只写进 negativePrompt");
    });
});

describe("负面要求不进入生成提示词（走查 #13）", () => {
    const row = createStoryboardRow(1, {
        id: "row-1",
        plotDescription: "黑手套一拳砸桌",
        imageGenerationPrompt: "金属桌左侧特写，黑手套拳头悬在桌面上一掌高",
        videoMotionPrompt: "拳头下砸桌面，杯体始终竖直，茶面保持平静",
        negativePrompt: "杯子侧翻，茶水溅出，按钮触发",
    });
    const script: CanvasNodeData = {
        ...createCanvasNode(CanvasNodeType.Script, { x: 0, y: 0 }, { storyboard: { rows: [row], visibleColumns: ["shotNumber"], referenceNodeIds: [] } }),
        id: "script-1",
        title: "分镜脚本",
    };

    for (const type of [CanvasNodeType.Video, CanvasNodeType.Image]) {
        test(`从分镜行拖出的${type === CanvasNodeType.Video ? "视频" : "图片"}节点`, () => {
            const target: CanvasNodeData = { ...createCanvasNode(type, { x: 600, y: 0 }, { status: "idle" }), id: "target" };
            const attached = attachStoryboardConnections([script, target], [], [{ id: "edge", fromNodeId: script.id, toNodeId: target.id, fromHandleId: `row:${row.id}` }]);
            const node = attached.nodes.find((item) => item.id === target.id)!;
            const context = buildNodeGenerationContext(target.id, attached.nodes, attached.connections, node.metadata?.composerContent ?? "", [], true, { preserveMediaBindings: true });
            expect(context.prompt).toContain(type === CanvasNodeType.Video ? "茶面保持平静" : "黑手套拳头悬在桌面上一掌高");
            expect(context.prompt).not.toContain("侧翻");
            expect(context.prompt).not.toContain("负面要求");
        });
    }
});
