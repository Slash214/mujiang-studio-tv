import { nanoid } from "nanoid";
import { patchCanvasDocument } from "@/services/api/operations";
import { http } from "@/services/api/request";
import type { CanvasConnection, CanvasNodeData, CanvasNodeMetadata } from "@/types/canvas";

type SceneDocument = { revision: number; nodes: CanvasNodeData[]; connections: CanvasConnection[] };
const readDocument = async (canvasId: string) => (await http.get<{ project: SceneDocument }>(
    "/canvas-projects/" + encodeURIComponent(canvasId),
)).project;

export async function persistSceneViewNode(
    canvasId: string, node: CanvasNodeData, connections: CanvasConnection[],
    output?: CanvasNodeMetadata,
    read = readDocument, patch = patchCanvasDocument,
) {
    const doc = await read(canvasId);
    const [master] = connections;
    if (!master || connections.some(edge => !doc.nodes.some(n => n.id === edge.fromNodeId))) throw new Error("场景主图已移除，请刷新画布");
    const current = doc.nodes.find(n => n.id === node.id);
    if (current && (current.metadata?.sceneMasterId !== master.fromNodeId || current.metadata?.sceneDirection !== node.metadata?.sceneDirection)) throw new Error("方位节点已变更，请刷新画布");
    if (output && !current) throw new Error("方位节点已删除，成图可在任务中心查看");
    if (output && current?.metadata?.storageKey && current.metadata.storageKey !== output.storageKey) throw new Error("方位节点已绑定其他图片，请刷新画布");
    const next = current || node;
    const missing = connections.filter(edge => !doc.connections.some(c => c.fromNodeId === edge.fromNodeId && c.toNodeId === node.id));
    if (!output && current && !missing.length) return;
    await patch({
        canvasId, baseRevision: doc.revision, operationId: nanoid(),
        upsertNodes: [output ? { ...next, metadata: { ...next.metadata, ...output } } : next],
        ...(missing.length ? { upsertConnections: missing } : {}),
        ...(current ? { expectedNodes: { [node.id]: current } } : {}),
        requireBaseRevision: true,
    });
}
