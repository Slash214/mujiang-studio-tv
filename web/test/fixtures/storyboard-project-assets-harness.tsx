import { App as AntApp, ConfigProvider } from "antd";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { CanvasProjectLinkContext } from "../../src/components/canvas/canvas-project-link-context";
import { StoryboardAssetBindingPanel } from "../../src/components/canvas/storyboard-assets-cell";
import { createStoryboardRow } from "../../src/lib/canvas/canvas-project-domain";
import { projectReferenceAssets } from "../../src/lib/canvas/canvas-project-reference-assets";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { buildCanvasAssetPayloadNodes } from "../../src/pages/canvas/canvas-upload-asset-payload";
import { useStoryboardProjectAssets } from "../../src/pages/canvas/use-storyboard-project-assets";
import type { ProjectAsset, ProjectDetail } from "../../src/services/api/projects";
import { CanvasNodeType, type CanvasNodeData, type StoryboardAssetBinding } from "../../src/types/canvas";

const character = (id: string, title: string, aliases: string[] = []): ProjectAsset => ({
    id, title, mediaType: "entity", category: "character", status: "confirmed", versionCount: 1, usages: [], position: 0, updatedAt: "2026-12-03T08:00:00.000Z",
    character: { versionId: `${id}-v1`, version: 1, definition: { aliases }, representations: [], visualStatus: "ready", voiceStatus: "missing" },
});

// 《图灵》项目实测形状：3 个已确认角色，kind=entity、category=character。
const detail = {
    project: { id: "project-turing", name: "图灵测试的盲区" },
    assets: [character("lynn", "林恩", ["Lynn"]), character("interrogator", "审讯官"), character("yuan", "小远")],
    units: [], assetFolders: [],
} as unknown as ProjectDetail;

const scriptNode = (): CanvasNodeData => ({
    id: "script", type: CanvasNodeType.Script, title: "分镜脚本", position: { x: 0, y: 0 }, width: 900, height: 600,
    metadata: {
        workflowKind: "storyboard",
        storyboard: {
            visibleColumns: [], referenceNodeIds: [],
            rows: [
                createStoryboardRow(1, { id: "row-1", characters: [{ characterName: "林恩" }, { characterName: "审讯官" }] }),
                createStoryboardRow(2, { id: "row-2", characters: [{ characterName: " lynn " }, { characterName: "路人甲" }] }),
            ],
        },
    },
});

function Output({ value }: { value: unknown }) {
    return <output data-testid="out">{JSON.stringify(value)}</output>;
}

/** 分镜行「+ 关联」面板：画布是空的，项目里有 3 个角色。 */
function PanelFixture() {
    const [bindings, setBindings] = useState<StoryboardAssetBinding[]>([]);
    const [nodes, setNodes] = useState<CanvasNodeData[]>([]);
    const [inserted, setInserted] = useState<string[]>([]);
    const insertProjectAssets = async (assets: ProjectAsset[]) => {
        setInserted((current) => [...current, ...assets.map((asset) => asset.title)]);
        const placed = await buildCanvasAssetPayloadNodes(assets.map((asset) => ({ kind: "character" as const, title: asset.title, assetId: asset.id, versionId: asset.character!.versionId, prompt: asset.title, aliases: [], definition: {} })), { x: 0, y: 0 });
        setNodes((current) => [...current, ...placed]);
        return placed;
    };
    return (
        <CanvasProjectLinkContext.Provider value={{ linkedProjectId: "project-turing", projectAssets: projectReferenceAssets(detail), insertProjectAssets }}>
            <StoryboardAssetBindingPanel bindings={bindings} nodes={nodes} onChange={setBindings} />
            <Output value={{ inserted, bindings: bindings.map((binding) => ({ title: nodes.find((node) => node.id === binding.nodeId)?.title, role: binding.role })) }} />
        </CanvasProjectLinkContext.Provider>
    );
}

/** 拆分结果只有角色名：自动对上项目角色，并把角色卡放上画布（只放一次）。 */
function AutoLinkFixture({ failure }: { failure: boolean }) {
    const [canvasId, setCanvasId] = useState("canvas-test");
    const failedOnce = useRef(false);
    const [nodes, setNodes] = useState<CanvasNodeData[]>(() => [scriptNode()]);
    const nodesRef = useRef(nodes);
    nodesRef.current = nodes;
    const [insertCalls, setInsertCalls] = useState(0);
    const { insertProjectAssets } = useStoryboardProjectAssets({
        canvasId, linkedProjectId: canvasId === "canvas-test" ? detail.project.id : "new-project", detail, projectLoaded: true, readOnly: false, nodes, nodesRef,
        setNodes: (value) => setNodes((current) => { const next = typeof value === "function" ? value(current) : value; nodesRef.current = next; return next; }),
        insertPayloads: async (payloads, position) => {
            setInsertCalls((count) => count + 1);
            if (failure && !failedOnce.current) {
                failedOnce.current = true;
                throw new Error("插入失败");
            }
            const placed = await buildCanvasAssetPayloadNodes(payloads, position || { x: 0, y: 0 });
            setNodes((current) => { const next = [...current, ...placed]; nodesRef.current = next; return next; });
            return placed;
        },
    });
    const rows = nodes.find((node) => node.id === "script")?.metadata?.storyboard?.rows || [];
    return <>
        <button onClick={() => { void insertProjectAssets(detail.assets); }}>重试关联</button>
        <button onClick={() => {
            void insertProjectAssets(detail.assets);
            flushSync(() => setCanvasId("switched"));
        }}>切换画布</button>
        <Output value={{
        insertCalls,
        rows: rows.map((row) => row.characters.map((ref) => [ref.characterName, ref.characterAssetId || null, ref.characterVersionId || null])),
        characterNodes: nodes.filter((node) => node.metadata?.workflowKind === "character").map((node) => ({ title: node.title, assetId: node.metadata?.characterAssetId, y: node.position.y })),
    }} /></>;
}

export function mountStoryboardProjectAssetsHarness(root: HTMLElement) {
    const fixture = new URLSearchParams(window.location.search).get("fixture");
    createRoot(root).render(
        <ConfigProvider theme={getAntThemeConfig(false)}>
            <AntApp>{fixture?.startsWith("auto-link") ? <AutoLinkFixture failure={fixture === "auto-link-fail"} /> : <PanelFixture />}</AntApp>
        </ConfigProvider>,
    );
}
