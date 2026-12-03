import { beforeEach, describe, expect, test } from "bun:test";

import { createStoryboardRow } from "@/lib/canvas/canvas-project-domain";
import { buildGenerationTaskNodeResult } from "@/lib/canvas/canvas-generation-task-sync";
import { repairStoryboardNodeFromContent, storyboardRowsFromTask } from "@/lib/canvas/canvas-storyboard-result";
import { bindBackendCanvasGenerationResult } from "@/services/canvas-generation-consumer";
import type { GenerationTask } from "@/services/api/task-center";
import { useCanvasStore, type CanvasProject } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

// 模型按契约返回的 10 行分镜（《图灵》实测形状：characters 是角色名数组，时长是数字或字符串）。
const modelRows = Array.from({ length: 10 }, (_, index) => ({
    shotNumber: index + 1,
    durationSeconds: index === 0 ? "8" : 5,
    plotDescription: `第 ${index + 1} 镜：审讯室里的对峙`,
    dialogue: index === 1 ? "你确定自己是人类吗？" : "",
    characters: index === 1 ? ["审讯官", "林恩"] : ["林恩"],
    shotSize: "近景",
    camera: "缓慢推镜",
    performanceBlocking: "林恩低头，手指敲桌",
    continuityOut: "林恩抬头",
    videoMotionPrompt: "镜头推近，停在林恩眼睛",
    mustHave: ["单向玻璃", "台灯", "录音机", "多余项"],
}));
const modelText = JSON.stringify({ title: "图灵测试的盲区", rows: modelRows });

function emptyScriptNode(metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData {
    return {
        id: "script", type: CanvasNodeType.Script, title: "分镜脚本", position: { x: 0, y: 0 }, width: 900, height: 600,
        metadata: {
            workflowKind: "storyboard",
            storyboard: { rows: [1, 2, 3].map((shot) => createStoryboardRow(shot)), visibleColumns: ["shotNumber"], referenceNodeIds: [] },
            ...metadata,
        },
    };
}

function storyboardTask(): GenerationTask {
    return {
        id: "task-storyboard", type: "canvas_text", status: "succeeded", prompt: "拆分剧本", attempts: 1,
        createdAt: "2026-12-03T00:00:00.000Z", updatedAt: "2026-12-03T00:00:00.000Z",
        resultJson: JSON.stringify({ mode: "text", reasoning: "思考", text: modelText }),
    };
}

function project(nodes: CanvasNodeData[]): CanvasProject {
    return {
        id: "canvas-1", revision: 5, title: "画布", createdAt: "2026-12-03T00:00:00.000Z", updatedAt: "2026-12-03T00:00:00.000Z",
        nodes, connections: [], chatSessions: [], activeChatId: null, backgroundMode: "grid", showImageInfo: false,
        viewport: { x: 0, y: 0, k: 1 }, directorScenes: [],
    };
}

function expectTenMappedRows(node: CanvasNodeData) {
    const rows = node.metadata?.storyboard?.rows ?? [];
    expect(node.type).toBe(CanvasNodeType.Script);
    expect(node.metadata?.content).toBeUndefined();
    expect(rows).toHaveLength(10);
    expect(rows.map((row) => row.shotNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows[0]).toMatchObject({ durationSeconds: 8, plotDescription: "第 1 镜：审讯室里的对峙", shotSize: "近景", camera: "缓慢推镜", performanceBlocking: "林恩低头，手指敲桌", continuityOut: "林恩抬头", videoMotionPrompt: "镜头推近，停在林恩眼睛" });
    expect(rows[1]).toMatchObject({ durationSeconds: 5, dialogue: "你确定自己是人类吗？", characters: [{ characterName: "审讯官" }, { characterName: "林恩" }] });
    expect(rows[0].mustHave).toEqual(["单向玻璃", "台灯", "录音机"]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(10);
}

describe("分镜任务成功后镜头表要更新", () => {
    beforeEach(() => useCanvasStore.setState({ projects: [] }));

    test("后端绑定只写回正文时，画布落地前把 10 行分镜展开进表格", async () => {
        const loading = emptyScriptNode({ taskId: "task-storyboard", status: "loading" });
        // 后端 bind 的真实结果：正文进了 metadata.content，storyboard.rows 仍是 3 行空行。
        const bound = emptyScriptNode({ taskId: "task-storyboard", status: "success", content: modelText });
        const nodesRef = { current: [loading] };
        await bindBackendCanvasGenerationResult({
            canvasId: "canvas-1", nodeId: "script", task: storyboardTask(), isCurrent: () => true, nodesRef,
            setNodes: (value) => { nodesRef.current = typeof value === "function" ? value(nodesRef.current) : value; },
            runtime: {
                hydrateOutputs: async () => undefined,
                persistDocument: async () => undefined,
                bindOutput: async (input) => ({ op: "canvas.task.bind", opId: input.operationId, replayed: false, revision: 5,
                    result: { applied: true, canvasId: "canvas-1", nodeId: "script", taskId: "task-storyboard", bindingStatus: "bound" as const, revision: 5, canvas: project([bound]), node: bound } }),
                adoptConfirmedProjection: async (adopted) => adopted,
                captureScope: () => ({ userScope: "user", epoch: 1 }),
                liveScope: () => ({ userScope: "user", epoch: 1 }),
            },
        });
        const script = nodesRef.current.find((node) => node.id === "script")!;
        expectTenMappedRows(script);
        expect(script.title).toBe("图灵测试的盲区");
        // 前端实时路径和后端绑定路径对同一任务给出同一组行 ID，不会互相覆盖出两套行。
        expect(script.metadata?.storyboard?.rows.map((row) => row.id)).toEqual(storyboardRowsFromTask(storyboardTask()).rows.map((row) => row.id));
    });

    test("已经卡住的画布：打开时从节点正文补出镜头行", () => {
        const stuck = emptyScriptNode({ taskId: "task-storyboard", status: "success", content: modelText });
        const repaired = repairStoryboardNodeFromContent(stuck);
        expectTenMappedRows(repaired);
        // 补过一次后正文清空，再打开不会重复覆盖用户之后的编辑。
        expect(repairStoryboardNodeFromContent(repaired)).toBe(repaired);
    });

    test("正文解析不出分镜表时节点标为失败并给出原因", () => {
        const broken = emptyScriptNode({ taskId: "task-storyboard", status: "success", content: "| 镜号 | 画面 |\n| 1 | 推门 |" });
        const repaired = repairStoryboardNodeFromContent(broken);
        expect(repaired.metadata?.status).toBe("error");
        expect(repaired.metadata?.errorDetails).toContain("分镜结果解析失败");
        expect(repaired.metadata?.storyboard?.rows).toHaveLength(3);
        expect(repairStoryboardNodeFromContent(repaired)).toBe(repaired);
    });

    test("离线同步任务结果时分镜节点保持分镜脚本类型", async () => {
        const result = await buildGenerationTaskNodeResult(emptyScriptNode({ taskId: "task-storyboard", status: "loading" }), storyboardTask());
        expectTenMappedRows(result);
        expect(result.metadata?.taskId).toBe("task-storyboard");
        expect(result.metadata?.status).toBe("success");
    });
});
