import type { CanvasGenerationBatch, CanvasGenerationBatchStatus, CanvasNodeMetadata, StoryboardRow } from "@/types/canvas";

const TASK_CAPACITY_MESSAGE = /同时排队或运行的任务最多 \d+ 个/;

export function isGenerationTaskCapacityError(error: unknown) {
    return error instanceof Error && TASK_CAPACITY_MESSAGE.test(error.message);
}

export function isGenerationSubmissionUncertainError(error: unknown) {
    if (error && typeof error === "object" && "code" in error && (error as { code?: unknown }).code === "submission_uncertain") {
        return true;
    }
    const message = error instanceof Error ? error.message : error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message || "") : String(error || "");
    return /(?:^|\D)524(?:\D|$)|提交状态不确定|可能仍在服务端执行/i.test(message);
}

export function generationBatchStatus(batch: CanvasGenerationBatch): CanvasGenerationBatchStatus {
    const statuses = batch.items.map((item) => item.status);
    if (statuses.length > 0 && statuses.every((status) => status === "succeeded")) return "completed";
    if (statuses.some((status) => status === "waiting" || status === "submitting" || status === "queued" || status === "running")) {
        return statuses.some((status) => status !== "waiting") ? "running" : "queued";
    }
    if (statuses.some((status) => status === "failed")) return "partial_failed";
    return "cancelled";
}

/** 旧画布可能没有记录分镜图批次并发；恢复时也逐镜提交。 */
export function nextGenerationBatchItems(
    batch: CanvasGenerationBatch,
    availableSlots: number,
    nodes: ReadonlyMap<string, { metadata?: CanvasNodeMetadata }>,
) {
    const limit = batch.mode === "storyboard_image" ? 1 : (batch.concurrency || Infinity);
    const occupied = batch.items.filter((item) => {
        if (item.status === "submitting" || item.status === "queued" || item.status === "running") return true;
        const metadata = nodes.get(item.nodeId)?.metadata;
        // 刷新后任务可能已写进节点，而批次项还在等待下一次对账。
        return item.status === "waiting" && Boolean(metadata?.taskId) && (metadata?.taskStatus === "queued" || metadata?.taskStatus === "running");
    }).length;
    const slots = Math.min(availableSlots, limit - occupied);
    if (slots <= 0) return [];
    return batch.items.filter((item) => {
        const node = nodes.get(item.nodeId);
        return item.status === "waiting" && node && !node.metadata?.taskId && !(node.metadata?.status === "success" && node.metadata.content);
    }).slice(0, slots);
}

/** 已成功或尚在取回成片的镜头都不进入估价和付费提交。 */
export function pendingStoryboardImageRows<T extends Pick<StoryboardRow, "id" | "imageNodeId">>(
    rows: T[], nodes: ReadonlyArray<{ id: string; metadata?: CanvasNodeMetadata }>, batches: readonly CanvasGenerationBatch[],
) {
    const byId = new Map(nodes.map(node => [node.id, node.metadata]));
    const reserved = new Set<string>();
    for (const batch of batches) {
        if (batch.mode !== "storyboard_image") continue;
        for (const item of batch.items) {
            if (item.status !== "failed" && item.status !== "cancelled") reserved.add(item.rowId);
        }
    }
    return rows.filter(row => {
        if (reserved.has(row.id)) return false;
        const meta = row.imageNodeId ? byId.get(row.imageNodeId) : undefined;
        if (meta?.content || meta?.status === "success" || meta?.status === "loading") return false;
        return !meta?.taskId || meta.taskStatus === "failed" || meta.taskStatus === "cancelled" || (!meta.taskStatus && meta.status === "error");
    });
}
