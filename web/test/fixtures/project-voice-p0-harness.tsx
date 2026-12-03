import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App as AntApp, ConfigProvider } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CanvasAudioDirectVoice } from "../../src/components/canvas/canvas-audio-direct-voice";
import { CanvasProjectAttachDialog } from "../../src/components/canvas/canvas-project-attach-dialog";
import { CanvasProjectLinkContext } from "../../src/components/canvas/canvas-project-link-context";
import { CreativeBibleDrawer } from "../../src/components/project/creative-bible-drawer";
import { getAntThemeConfig } from "../../src/lib/app-theme";
import { CanvasCreateProjectModal } from "../../src/pages/canvas/canvas-create-project-modal";
import { useCanvasProjectCreation } from "../../src/pages/canvas/use-canvas-project-creation";
import { createModelChannel, defaultConfig } from "../../src/stores/use-config-store";
import type { CanvasNodeMetadata } from "../../src/types/canvas";

/** 页面把结果写进 <output>，测试按真实界面操作后读它。 */
function Output({ value }: { value: unknown }) {
    return <output data-testid="out">{JSON.stringify(value)}</output>;
}

function CreateFixture() {
    const [open, setOpen] = useState(true);
    const [result, setResult] = useState<unknown>(null);
    const [error, setError] = useState("");
    const creation = useCanvasProjectCreation({ onCreated: (created) => { setOpen(false); setResult(created); }, onError: (failure) => setError(failure instanceof Error ? failure.message : String(failure)) });
    return <>
        <CanvasCreateProjectModal open={open} creating={creation.creating} onCreate={(intent) => void creation.create(intent)} onCancel={() => setOpen(false)} />
        {error ? <p role="status">{error}</p> : null}
        <Output value={result} />
    </>;
}

function AttachFixture() {
    const [open, setOpen] = useState(true);
    const [events, setEvents] = useState<string[]>([]);
    return <>
        <button type="button" onClick={() => setOpen(true)}>打开关联</button>
        <CanvasProjectAttachDialog open={open} canvasId="canvas-old" canvasTitle="弑神录：烬雪" prepare={async () => 7} onClose={() => setOpen(false)}
            onAttached={(result) => setEvents((current) => [...current, `attached:${result.projectId}`])}
            onReloadCanvas={() => setEvents((current) => [...current, "reload"])} />
        <Output value={events} />
    </>;
}

const elevenLabsChannel = createModelChannel({ id: "mujiang-elevenlabs", models: ["eleven_v4", "eleven_v3"], modelProfiles: [{ model: "eleven_v4", capability: "audio" }, { model: "eleven_v3", capability: "audio" }] });
const openaiChannel = createModelChannel({ id: "openai", models: ["gpt-4o-mini-tts"], modelProfiles: [{ model: "gpt-4o-mini-tts", capability: "audio" }] });

function VoiceFixture({ linked, characterCount, initialModel }: { linked: boolean; characterCount: number; initialModel: string }) {
    const [metadata, setMetadata] = useState<CanvasNodeMetadata>({ model: initialModel });
    const [mountKey, setMountKey] = useState(0);
    const [actions, setActions] = useState<string[]>([]);
    const config = { ...defaultConfig, channels: [elevenLabsChannel, openaiChannel], model: metadata.model || initialModel };
    return (
        <CanvasProjectLinkContext.Provider value={{
            linkedProjectId: linked ? "project-1" : undefined,
            openProjectCharacters: linked ? () => setActions((current) => [...current, "characters"]) : undefined,
            openAttachProject: linked ? undefined : () => setActions((current) => [...current, "attach"]),
        }}>
            <div style={{ width: 420, padding: 16 }}>
                <CanvasAudioDirectVoice key={mountKey} metadata={metadata} config={config} characterCount={characterCount} onChange={(patch) => setMetadata((current) => ({ ...current, ...patch }))} />
                <button type="button" onClick={() => setMountKey((key) => key + 1)}>重开节点</button>
                <Output value={{ metadata, actions }} />
            </div>
        </CanvasProjectLinkContext.Provider>
    );
}

function BibleFixture() {
    const [open, setOpen] = useState(true);
    return <><button type="button" onClick={() => setOpen(true)}>打开设定集</button><CreativeBibleDrawer open={open} onClose={() => setOpen(false)} canvasId="canvas-1" /></>;
}

function Fixture() {
    const params = new URLSearchParams(location.search);
    switch (params.get("fixture")) {
        case "create": return <CreateFixture />;
        case "attach": return <AttachFixture />;
        case "voice": return <VoiceFixture linked={params.get("linked") === "1"} characterCount={Number(params.get("characters") || 0)} initialModel={params.get("model") || "mujiang-elevenlabs::eleven_v4"} />;
        case "bible": return <BibleFixture />;
        default: return null;
    }
}

export function mountProjectVoiceHarness(root: HTMLElement) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    createRoot(root).render(
        <QueryClientProvider client={client}>
            <ConfigProvider theme={getAntThemeConfig(false)}>
                <AntApp><Fixture /></AntApp>
            </ConfigProvider>
        </QueryClientProvider>,
    );
}
