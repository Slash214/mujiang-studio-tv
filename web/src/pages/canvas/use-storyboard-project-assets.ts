import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";

import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { resolveProjectAssetInsertPayload } from "@/components/canvas/project-asset-insert-payload";
import { canvasNodeForProjectAsset, matchStoryboardRowCharacters, projectCharacterIdentities } from "@/lib/canvas/canvas-project-reference-assets";
import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";
import { useAssetStore } from "@/stores/use-asset-store";
import { CanvasNodeType, type CanvasNodeData, type Position } from "@/types/canvas";

type Options = {
    detail?: ProjectDetail;
    projectLoaded: boolean;
    readOnly: boolean;
    nodes: CanvasNodeData[];
    nodesRef: { current: CanvasNodeData[] };
    setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>;
    insertPayloads: (payloads: InsertAssetPayload[], position?: Position) => Promise<CanvasNodeData[]>;
};

/**
 * 分镜表和项目资产之间的桥：
 * - insertProjectAssets：把项目角色/素材放上画布（已经在画布上的直接复用），供分镜行「+ 关联」使用；
 * - 拆分结果里只有角色名时，自动对上同名项目角色，并把还不在画布上的角色卡放到分镜表下方，生成时才能引用到。
 */
export function useStoryboardProjectAssets({ detail, projectLoaded, readOnly, nodes, nodesRef, setNodes, insertPayloads }: Options) {
    const { message } = App.useApp();
    const insertProjectAssets = useCallback(async (assets: ProjectAsset[], position?: Position) => {
        const existing: CanvasNodeData[] = [];
        const missing: ProjectAsset[] = [];
        for (const asset of assets) {
            const node = canvasNodeForProjectAsset(nodesRef.current, asset);
            if (node) existing.push(node);
            else missing.push(asset);
        }
        if (!missing.length) return existing;
        const mediaById = new Map(useAssetStore.getState().assets.map((asset) => [asset.id, asset]));
        const payloads = await Promise.all(missing.map((asset) => resolveProjectAssetInsertPayload(asset, mediaById.get(asset.id))));
        return [...existing, ...(await insertPayloads(payloads, position))];
    }, [insertPayloads, nodesRef]);

    const linking = useRef(false);
    useEffect(() => {
        if (!projectLoaded || readOnly || !detail || linking.current) return;
        const characters = projectCharacterIdentities(detail);
        if (!characters.length) return;
        const scripts = nodes.filter((node) => node.type === CanvasNodeType.Script && node.metadata?.storyboard?.rows.length);
        const matchedById = new Map<string, ProjectAsset>();
        let anchor: CanvasNodeData | undefined;
        for (const script of scripts) {
            const { matched } = matchStoryboardRowCharacters(script.metadata!.storyboard!.rows, characters);
            if (!matched.length) continue;
            anchor ||= script;
            matched.forEach((identity) => matchedById.set(identity.asset.id, identity.asset));
        }
        if (!anchor) return;
        // 先写回行里的角色 ID：之后的渲染不会再命中这里，插入角色卡失败也不会反复重试。
        setNodes((current) => current.map((node) => {
            const rows = node.type === CanvasNodeType.Script ? node.metadata?.storyboard?.rows : undefined;
            if (!rows?.length) return node;
            const next = matchStoryboardRowCharacters(rows, characters).rows;
            return next === rows ? node : { ...node, metadata: { ...node.metadata, storyboard: { ...node.metadata!.storyboard!, rows: next } } };
        }));
        const missing = [...matchedById.values()].filter((asset) => !canvasNodeForProjectAsset(nodesRef.current, asset));
        if (!missing.length) return;
        linking.current = true;
        // 插入位置是新节点的中心点：角色卡约 320×260，中心下移半个卡高，让卡片上沿离分镜表 80px。
        const position = { x: anchor.position.x + 160, y: anchor.position.y + anchor.height + 80 + 130 };
        void insertProjectAssets(missing, position)
            .catch((error) => message.warning(error instanceof Error ? `分镜角色已对上项目角色，但角色卡没能放上画布：${error.message}` : "分镜角色已对上项目角色，但角色卡没能放上画布"))
            .finally(() => { linking.current = false; });
    }, [detail, insertProjectAssets, message, nodes, nodesRef, projectLoaded, readOnly, setNodes]);

    return { insertProjectAssets };
}
