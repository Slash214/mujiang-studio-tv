import { expect, test } from "bun:test";
import { generationBatchStatus, nextGenerationBatchItems } from "@/lib/canvas/canvas-generation-batch";
import type { CanvasGenerationBatch, CanvasNodeMetadata } from "@/types/canvas";

function storyboard(): CanvasGenerationBatch {
    return {
        id: "batch", projectId: "canvas", sourceNodeId: "script", mode: "storyboard_image", status: "queued",
        createdAt: "", updatedAt: "",
        items: Array.from({ length: 10 }, (_, index) => ({
            id: String(index), nodeId: "node-" + index, rowId: "shot-" + index, status: "waiting", retryCount: 0,
        })),
    };
}

test("10 镜按分镜顺序逐个提交；限流重新排队和刷新都不会让下一镜抢跑", () => {
    const batch = storyboard();
    const nodes = new Map<string, { metadata?: CanvasNodeMetadata }>(batch.items.map(item => [item.nodeId, {}]));
    for (const expected of batch.items) {
        expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual([expected]);
        for (const status of ["submitting", "queued", "running", "queued", "running"] as const) {
            expected.status = status;
            expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual([]);
        }
        expected.status = "succeeded";
    }
    expect(generationBatchStatus(batch)).toBe("completed");
    expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual([]);
});

test("旧批次刷新时等待已受理任务，不重复提交已经出片的节点", () => {
    const batch = storyboard();
    const nodes = new Map<string, { metadata?: CanvasNodeMetadata }>(batch.items.map(item => [item.nodeId, {}]));
    nodes.set("node-0", { metadata: { taskId: "first", taskStatus: "running" } });
    expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual([]);
    nodes.set("node-0", { metadata: { status: "success", content: "resource:done" } });
    expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual([batch.items[1]]);
    batch.mode = "batch_image";
    batch.concurrency = 3;
    expect(nextGenerationBatchItems(batch, 10, nodes)).toEqual(batch.items.slice(1, 4));
});
