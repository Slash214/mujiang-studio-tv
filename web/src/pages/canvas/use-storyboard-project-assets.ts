import { useCallback, useEffect, useLayoutEffect, useMemo, type Dispatch, type SetStateAction } from "react";
import { App } from "antd";

import type { InsertAssetPayload } from "@/components/canvas/asset-picker-modal";
import { resolveProjectAssetInsertPayload } from "@/components/canvas/project-asset-insert-payload";
import { canvasNodeForProjectAsset, matchStoryboardRowCharacters, projectCharacterIdentities } from "@/lib/canvas/canvas-project-reference-assets";
import type { ProjectAsset, ProjectDetail } from "@/services/api/projects";
import { useAssetStore } from "@/stores/use-asset-store";
import { CanvasNodeType, type CanvasNodeData, type Position } from "@/types/canvas";

type Options = {
    canvasId: string;
    linkedProjectId?: string;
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
export function useStoryboardProjectAssets({ canvasId, linkedProjectId, detail, projectLoaded, readOnly, nodes, nodesRef, setNodes, insertPayloads }: Options) {
    const { message } = App.useApp();
    const scope = useMemo(() => ({ active: false, attempted: new Set<string>() }), [canvasId, linkedProjectId, projectLoaded, readOnly]);
    useLayoutEffect(() => {
        scope.active = Boolean(canvasId && linkedProjectId && projectLoaded && !readOnly);
        return () => { scope.active = false; };
    }, [scope, canvasId, linkedProjectId, projectLoaded, readOnly]);
    const insertProjectAssets = useCallback(async (assets: ProjectAsset[], position?: Position) => {
        if (!scope.active) return [];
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
        if (!scope.active) return [];
        const inserted = await insertPayloads(payloads, position);
        return scope.active ? [...existing, ...inserted] : [];
    }, [insertPayloads, nodesRef, scope]);

    useEffect(() => {
        if (!scope.active || !detail || detail.project.id !== linkedProjectId) return;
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
        const available = new Set([...matchedById.values()].filter((asset) => canvasNodeForProjectAsset(nodes, asset)).map((asset) => asset.id));
        if (available.size) {
            setNodes((current) => {
                if (!scope.active) return current;
                return current.map((node) => {
                    const rows = node.type === CanvasNodeType.Script ? node.metadata?.storyboard?.rows : undefined;
                    if (!rows?.length) return node;
                    const next = matchStoryboardRowCharacters(rows, characters, available).rows;
                    return next === rows ? node : { ...node, metadata: { ...node.metadata, storyboard: { ...node.metadata!.storyboard!, rows: next } } };
                });
            });
        }
        const missing = [...matchedById.values()].filter((asset) => !available.has(asset.id) && !scope.attempted.has(asset.id));
        if (!missing.length) return;
        missing.forEach((asset) => scope.attempted.add(asset.id));
        const position = { x: anchor.position.x + 160, y: anchor.position.y + anchor.height + 80 + 130 };
        const warn = () => { if (scope.active) message.warning("角色卡未放上画布，可在分镜行点「+ 关联」从项目资产重试"); };
        void insertProjectAssets(missing, position).then((inserted) => {
            if (missing.some((asset) => !canvasNodeForProjectAsset(inserted, asset))) warn();
        }).catch(warn);
    }, [detail, insertProjectAssets, linkedProjectId, message, nodes, scope, setNodes]);

    return { insertProjectAssets };
}
