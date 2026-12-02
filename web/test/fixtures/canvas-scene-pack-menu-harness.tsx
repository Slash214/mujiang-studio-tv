import { App as AntApp, ConfigProvider } from "antd";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { CanvasNodeToolbar } from "../../src/components/canvas/canvas-node-toolbar";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { applyScenePackAssignment } from "../../src/mujiang/scene-pack/assign";
import { ScenePackDialog } from "../../src/mujiang/scene-pack/scene-pack-dialog";
import { CanvasNodeType, type CanvasNodeData } from "../../src/types/canvas";

const master: CanvasNodeData = {
    id: "scene-master",
    type: CanvasNodeType.Image,
    title: "场景_石板街_雷兽过后",
    position: { x: 0, y: 0 },
    width: 480,
    height: 270,
    metadata: { status: "success", content: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", storageKey: "resource:scene-master", assetCategory: "environment" },
};
const interior: CanvasNodeData = {
    ...master,
    id: "scene-interior",
    title: "场景_铁匠铺内",
    metadata: { ...master.metadata, storageKey: "resource:scene-interior", scenePack: { packId: "pack-interior", role: "master", label: "铁匠铺内" } },
};
const image = (id: string, title: string, metadata: CanvasNodeData["metadata"] = {}): CanvasNodeData => ({
    ...master, id, title, metadata: { status: "success", content: master.metadata?.content, ...metadata },
});
export const initialNodes: CanvasNodeData[] = [
    master,
    interior,
    image("pack-window", "场景包_窗边"),
    image("pack-overhead", "场景包_俯视"),
    image("forge-reverse", "铁匠铺门口_反打", { sceneMasterId: interior.id, sceneDirection: "reverse", scenePack: { packId: "pack-interior", role: "angle", label: "反打", direction: "S" } }),
];

export type ScenePackHarnessCalls = { opened: string[]; existing: Array<{ interiorId?: string; palette: string }>; nodes: CanvasNodeData[] };

function Harness({ width, calls }: { width: number; calls: ScenePackHarnessCalls }) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [openNodeId, setOpenNodeId] = useState<string | null>(null);
    const [nodes, setNodes] = useState(initialNodes);
    useEffect(() => { calls.nodes = nodes; }, [calls, nodes]);
    // 真实画布里容器先于工具条挂载；这里等容器 ref 就绪后再挂工具条。
    const [containerReady, setContainerReady] = useState(false);
    useEffect(() => setContainerReady(true), []);
    const noop = () => undefined;
    return (
        <div ref={containerRef} data-testid="canvas" style={{ position: "relative", width, height: 720 }}>
            <div data-node-id={master.id} style={{ position: "absolute", left: 120, top: 260, width: master.width, height: master.height }} />
            {containerReady ? <CanvasNodeToolbar
                node={master}
                viewport={{ x: 0, y: 0, k: 1 }}
                containerRef={containerRef}
                onKeep={noop} onLeave={noop} onInfo={noop} onEditText={noop} onDecreaseFont={noop} onIncreaseFont={noop}
                onToggleDialog={noop} onAnnotate={noop} onGenerateImage={noop} onUpload={noop} onDownload={noop} onSaveAsset={noop}
                onMaskEdit={noop} onEmotion={noop} onPortraitTexture={noop} onCrop={noop} onSplit={noop} onLayerSplit={noop}
                onUpscale={noop} onSuperResolve={noop} onAngle={noop} onLighting={noop} onPanorama={noop} onViewImage={noop}
                onExtractVideoFrames={noop} onExtractAudioFromVideo={noop} onTrimVideoSegments={noop} onDepthCapture={noop}
                onSubtitleErase={noop} onSubtitles={noop} onTimeline={noop}
                extractingVideoFrames={false} extractingAudio={false} trimmingVideo={false}
                onCharacterSheet={noop} onReversePrompt={noop}
                onScenePack={(node) => { calls.opened.push(node.id); setOpenNodeId(node.id); }}
                onRetry={noop} onToggleFreeResize={noop} onToggleLocked={noop} onDelete={noop}
            /> : null}
            {openNodeId ? (
                <ScenePackDialog
                    master={nodes[0]}
                    nodes={nodes}
                    onCancel={() => setOpenNodeId(null)}
                    onConfirm={() => setOpenNodeId(null)}
                    onChooseExisting={(picked, palette) => { calls.existing.push({ interiorId: picked?.id, palette }); setOpenNodeId(null); }}
                    onAssign={(picks) => { setNodes(current => applyScenePackAssignment(current[0], current, picks)); setOpenNodeId(null); }}
                />
            ) : null}
        </div>
    );
}

export function mountScenePackMenuHarness(root: HTMLElement, width: number) {
    const calls: ScenePackHarnessCalls = { opened: [], existing: [], nodes: initialNodes };
    (window as unknown as { scenePackCalls: ScenePackHarnessCalls }).scenePackCalls = calls;
    createRoot(root).render(
        <ConfigProvider theme={getAntThemeConfig(false)}>
            <AntApp>
                <Harness width={width} calls={calls} />
            </AntApp>
        </ConfigProvider>,
    );
}
