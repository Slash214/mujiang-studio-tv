import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App as AntApp, ConfigProvider } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { ElevenLabsNodeSettings } from "../../src/components/canvas/elevenlabs-node-settings";
import { defaultConfig, createModelChannel } from "../../src/stores/use-config-store";
import { CanvasNodeContextMenu } from "../../src/components/canvas/canvas-context-menu";
import { CanvasCharacterReferenceModal } from "../../src/components/canvas/canvas-character-reference-modal";
import { CanvasNodeType, type CanvasNodeData } from "../../src/types/canvas";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { ProjectCharacterCard } from "../../src/pages/projects/detail/project-character-card";
import { ProjectCharacterVoiceModal } from "../../src/pages/projects/detail/project-character-voice-modal";
import type { ProjectAsset } from "../../src/services/api/projects";

export const initialAsset: ProjectAsset = {
    id: "asset-ajin",
    title: "阿烬",
    mediaType: "character",
    category: "character",
    status: "active",
    versionCount: 1,
    usages: [],
    position: 0,
    updatedAt: "2026-12-02T08:00:00.000Z",
    character: {
        versionId: "v1",
        version: 1,
        definition: { role: "铁匠学徒", appearance: "瘦高少年，短发", voiceLanguage: "普通话", voiceAge: "十七八岁少年", voiceTimbre: "干净、略沙哑" },
        representations: [],
        visualStatus: "missing",
        voiceStatus: "missing",
    },
};

function CanvasImageFixture({ bound }: { bound: boolean }) {
    const [menuOpen, setMenuOpen] = useState(true);
    const [character, setCharacter] = useState<CanvasNodeData | null>(null);
    const node: CanvasNodeData = { id:"dub-char-ajin", type:CanvasNodeType.Image, title:"阿烬",
        position:{x:0,y:0}, width:320, height:180, metadata:{storageKey:"resource:portrait", ...(bound && {workflowKind:"character", characterAssetId:initialAsset.id})} };
    const noop = () => undefined;
    return <>
        {menuOpen && <CanvasNodeContextMenu menu={{type:"node",nodeId:node.id,x:16,y:16}} node={node}
            canUndo={false} canRedo={false} canPaste={false} onClose={()=>setMenuOpen(false)}
            onAddNode={noop} onAddFolder={noop} onChooseStyle={noop} onOpenDirector={noop} onUpload={noop}
            onOpenAssets={noop} onOpenProjectCharacters={noop} onOpenGenerationHistory={noop} onUndo={noop}
            onRedo={noop} onPaste={noop} onCopyNode={noop} onCreateGenerationCopy={noop}
            onDuplicate={noop} onDelete={noop} onSaveAsset={noop} onViewMedia={noop} onEditText={noop}
            onOpenDrawing={noop} onGenerateImage={noop} onCopyContent={noop} onCopyMediaUrl={noop}
            onUploadToArkPrivateAsset={noop} onToggleFrame={noop} onCharacterVoice={()=>setCharacter(node)} />}
        {character && <CanvasCharacterReferenceModal node={character} open linkedProjectId="project-1" onClose={()=>setCharacter(null)} />}
    </>;
}

function SpeechSettingsFixture() {
    const [options, setOptions] = useState<NonNullable<NonNullable<CanvasNodeData["metadata"]>["providerOptions"]>>({});
    const channel = createModelChannel({id:"mujiang-elevenlabs",models:["eleven_v4"],modelProfiles:[{model:"eleven_v4",capability:"audio",supportedVoiceSettings:["stability","similarity_boost"]}]});
    return <><ElevenLabsNodeSettings config={{...defaultConfig,channels:[channel],model:"mujiang-elevenlabs::eleven_v4"}} options={options} onChange={setOptions} />
        <output>{JSON.stringify(options[channel.id] ?? {})}</output></>;
}

function Harness() {
    const [asset, setAsset] = useState(initialAsset);
    const [voiceAsset, setVoiceAsset] = useState<ProjectAsset | null>(null);
    const noop = () => undefined;
    return (
        <div style={{ width: 320, padding: 16 }}>
            <ProjectCharacterCard asset={asset} folderItems={[]} generating={false} removing={false} onOpen={noop} onEdit={noop} onGenerate={noop} onBindImages={noop}
                onBindVoice={() => setVoiceAsset(asset)} onMove={noop} onRemove={noop} />
            <ProjectCharacterVoiceModal
                key={voiceAsset?.id}
                projectId="project-1"
                asset={voiceAsset}
                dialogueSources={[{ dialogue: "铁匠：火候到了没有？" }, { dialogue: "阿烬：我来拉风箱！" }]}
                sample={null}
                onPickSample={noop}
                onClose={() => setVoiceAsset(null)}
                onBound={(detail) => { setAsset(detail.asset); setVoiceAsset(null); }}
            />
        </div>
    );
}

export function mountElevenLabsVoiceHarness(root: HTMLElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    createRoot(root).render(
        <QueryClientProvider client={client}>
            <ConfigProvider theme={getAntThemeConfig(false)}>
                <AntApp>
                    {location.search === "?speech" ? <SpeechSettingsFixture /> : location.search ? <CanvasImageFixture bound={location.search === "?bound"} /> : <Harness />}
                </AntApp>
            </ConfigProvider>
        </QueryClientProvider>,
    );
}
