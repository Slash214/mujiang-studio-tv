import { App as AntApp, ConfigProvider } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CanvasAssetTray } from "../../src/components/canvas/canvas-asset-tray";
import { CanvasNodeContextMenu } from "../../src/components/canvas/canvas-context-menu";
import { CanvasProjectLinkContext } from "../../src/components/canvas/canvas-project-link-context";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import type { ProjectAsset } from "../../src/services/api/projects";
import { CanvasNodeType, type CanvasNodeData } from "../../src/types/canvas";

const character = (id: string, title: string): ProjectAsset => ({
    id, title, mediaType: "entity", category: "character", status: "confirmed", versionCount: 1, usages: [], position: 0, updatedAt: "2026-12-03T08:00:00.000Z",
    character: { versionId: `${id}-v1`, version: 1, definition: {}, representations: [], visualStatus: "ready", voiceStatus: "missing" },
});
const projectAssets = [character("lynn", "林恩"), character("interrogator", "审讯官"), character("yuan", "小远")];

function Output({ value }: { value: unknown }) {
    return <output data-testid="out">{JSON.stringify(value)}</output>;
}

/** 关联项目的画布：底部「资产管理」。当前画布只有一张图。 */
function TrayFixture() {
    const [inserted, setInserted] = useState<string[]>([]);
    const canvasImage: CanvasNodeData = { id: "scene", type: CanvasNodeType.Image, title: "审讯室", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: {} };
    return (
        <CanvasProjectLinkContext.Provider value={{ linkedProjectId: "project-turing", projectAssets, insertProjectAssets: async (assets) => { setInserted((current) => [...current, ...assets.map((asset) => asset.title)]); return []; } }}>
            <div style={{ position: "fixed", left: 40, bottom: 40 }}>
                <CanvasAssetTray libraryAssets={[]} canvasImages={[canvasImage]} showLibrary={false} onInsertAsset={() => undefined} onFocusCanvasImage={() => undefined} />
            </div>
            <Output value={{ inserted }} />
        </CanvasProjectLinkContext.Provider>
    );
}

/** 关联项目画布上，右键一张生成的场景图。 */
function MenuFixture() {
    const [saved, setSaved] = useState<string[]>([]);
    const linked = new URLSearchParams(location.search).get("linked") !== "0";
    const node: CanvasNodeData = { id: "scene", type: CanvasNodeType.Image, title: "审讯室 · 场景图", position: { x: 0, y: 0 }, width: 320, height: 180, metadata: { content: "/scene.png", storageKey: "resource:scene" } };
    const noop = () => undefined;
    return <>
        <CanvasNodeContextMenu menu={{ type: "node", nodeId: node.id, x: 80, y: 80 }} node={node} isProjectLinked={linked}
            canUndo={false} canRedo={false} canPaste={false} onClose={noop}
            onAddNode={noop} onAddFolder={noop} onChooseStyle={noop} onOpenDirector={noop} onUpload={noop}
            onOpenAssets={noop} onOpenProjectCharacters={noop} onOpenGenerationHistory={noop} onUndo={noop}
            onRedo={noop} onPaste={noop} onCopyNode={noop} onCreateGenerationCopy={noop}
            onDuplicate={noop} onDelete={noop} onSaveAsset={noop} onViewMedia={noop} onEditText={noop}
            onOpenDrawing={noop} onGenerateImage={noop} onCopyContent={noop}
            onCopyMediaUrl={noop} onUploadToArkPrivateAsset={noop} onToggleFrame={noop}
            onSetAssetCategory={(category) => setSaved((current) => [...current, category])} />
        <Output value={{ saved }} />
    </>;
}

export function mountProjectAssetReuseHarness(root: HTMLElement) {
    const fixture = new URLSearchParams(location.search).get("fixture");
    createRoot(root).render(
        <ConfigProvider theme={getAntThemeConfig(false)}>
            <AntApp>{fixture === "menu" ? <MenuFixture /> : <TrayFixture />}</AntApp>
        </ConfigProvider>,
    );
}
