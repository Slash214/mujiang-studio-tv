import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App as AntApp, ConfigProvider } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";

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
                    <Harness />
                </AntApp>
            </ConfigProvider>
        </QueryClientProvider>,
    );
}
