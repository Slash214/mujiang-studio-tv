import { ContinuityReplayButton } from "@/mujiang/storyboard/continuity-replay-button";
import { makeRevisionNode } from "@/mujiang/storyboard/continuity-replay";
import { continuityPlan } from "@/mujiang/storyboard/continuity";
import { ContinuityButton } from "@/mujiang/storyboard/continuity-button";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App, ConfigProvider } from "antd";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CanvasScriptNodeContent } from "@/components/canvas/canvas-script-node";
import { StoryboardAssetsCell } from "@/components/canvas/storyboard-assets-cell";
import { deriveStoryboardPipelineProgress } from "@/lib/canvas/canvas-storyboard-progress";
import { CanvasNodeType, type CanvasNodeData, type StoryboardAssetBinding, type StoryboardRow } from "@/types/canvas";

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

const assetNode: CanvasNodeData = {
    id: "hero-image",
    type: CanvasNodeType.Image,
    title: "林岚定妆照",
    position: { x: 0, y: 0 },
    width: 320,
    height: 180,
    metadata: { content: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=" },
};

const sampleRow: StoryboardRow = {
    id: "row-1",
    shotNumber: 1,
    durationSeconds: 5,
    plotDescription: "雨夜出场",
    dialogue: "",
    characters: [],
    narrativeIntent: "",
    viewerPOV: "",
    performanceBlocking: "",
    shotSize: "",
    emotion: "",
    lightingAndAtmosphere: "",
    audioEffects: "",
    camera: "",
    motion: "",
    timeBeats: "",
    imageGenerationPrompt: "",
    videoMotionPrompt: "",
    mustHave: [],
    optionalDetails: [],
    continuityOut: "",
    negativePrompt: "",
    assetBindings: [],
    status: "idle",
};

const scriptNode: CanvasNodeData = {
    id: "script-1",
    type: CanvasNodeType.Script,
    title: "第一集分镜",
    position: { x: 0, y: 0 },
    width: 920,
    height: 460,
    metadata: { storyboard: { rows: [sampleRow], visibleColumns: [] } },
};

const noop = () => {};

function ReplayHarness() {
    const [submitted,setSubmitted]=useState("");
    const images=["旧甲","旧乙","新甲","新乙"].map(id=>({...assetNode,id,title:id,metadata:{...assetNode.metadata,storageKey:"resource:"+id}}));
    const row={...sampleRow, videoNodeId:"owner",assetBindings:images.slice(2).map(n=>({nodeId:n.id,role:"prop" as const,priority:10}))};
    const script={...scriptNode,metadata:{storyboard:{...scriptNode.metadata!.storyboard!,rows:[row]}}};
    const timeline=continuityPlan([row],[row.id],[124],{byShot:new Map([[row.id,["旧甲","旧乙"]]])});
    const owner:CanvasNodeData={...assetNode,id:"owner",type:CanvasNodeType.Video,metadata:{storageKey:"resource:clip",
        continuityJob:{scriptId:script.id,outputIds:["owner"],delivered:true,timeline,
            images:images.slice(0,2).map(n=>({id:n.id,name:n.title,type:"image/png",dataUrl:"",storageKey:n.metadata.storageKey}))}}};
    const nodes=[script,owner,...images];
    return <><ContinuityReplayButton nodes={nodes} connections={[]} scriptId={script.id} rowId={row.id} disabled={false}
        onSubmit={edit=>setSubmitted(makeRevisionNode(nodes,script.id,edit).metadata!.continuityJob!.timeline.shots[0].referenceNodeIds!.join(","))}/>
        <output data-testid="replay-refs">{submitted}</output></>;
}

function Harness() {
    const [bindings, setBindings] = useState<StoryboardAssetBinding[]>([]);
    const [canvasClicks, setCanvasClicks] = useState(0);
    const [chosen, setChosen] = useState(["row-1","row-2","row-3","row-4"]);
    const [submitted, setSubmitted] = useState("");
    const rows = Array.from({length:5}, (_,i) => ({ ...sampleRow, id:"row-"+(i+1), shotNumber:i+1,videoMotionPrompt:"shot" }));
    const nodes = [scriptNode, assetNode, { ...assetNode, id: "motion-video", type: CanvasNodeType.Video, title: "转身参考", metadata: { workflowKind: "shot" as const, storageKey: "resource:motion" } }];
    const pipeline = deriveStoryboardPipelineProgress(scriptNode, nodes, []);

    return (
        <QueryClientProvider client={queryClient}>
            <ConfigProvider theme={{ token: { motion: false } }} button={{ autoInsertSpace: false }}>
                <App>
                <button onClick={()=>setChosen(rows.map(r=>r.id))}>选中第5镜</button>
                <ContinuityButton rows={rows} nodes={[]} selected={chosen} disabled={false} onGenerate={(ids,frames,cuts)=>setSubmitted(JSON.stringify({ids,frames,cuts}))}/>
                <ReplayHarness />
                <output data-testid="continuity-submission">{submitted}</output>
                <div
                    data-testid="canvas-surface"
                    onClick={() => setCanvasClicks((count) => count + 1)}
                    style={{ padding: 48, display: "grid", gap: 32 }}
                >
                    <div data-testid="canvas-clicks">{canvasClicks}</div>
                    <div data-testid="binding-count">{bindings.length}</div>
                    <div style={{ width: 220 }}>
                        <StoryboardAssetsCell bindings={bindings} nodes={nodes} onChange={setBindings} />
                    </div>
                    <div style={{ width: 920, height: 460 }}>
                        <CanvasScriptNodeContent
                            node={scriptNode}
                            nodes={nodes}
                            pipeline={pipeline}
                            scale={1}
                            mentionReferences={[]}
                            onOpen={noop}
                            onCreateImageNodes={noop}
                            onCreateVideoNodes={noop}
                            onGenerateImages={noop}
                            onGenerateVideos={noop}
                            onVideoInputModeChange={noop}
                            onMergeVideos={noop}
                            onCreateActionBoards={noop}
                            onRetryBatch={noop}
                            onRetryBatchItem={noop}
                            onStopBatch={noop}
                            onAddRow={noop}
                            onRemoveRow={noop}
                            onUpdateRow={noop}
                            onPromptChange={noop}
                            onGenerateScript={noop}
                            onModelChange={noop}
                            onShotDurationChange={noop}
                            onShotCountChange={noop}
                            onComposerHeightChange={noop}
                            onConnectStart={noop}
                            onScrollTopChange={noop}
                        />
                    </div>
                </div>
                </App>
            </ConfigProvider>
        </QueryClientProvider>
    );
}

createRoot(document.getElementById("root")!).render(<Harness />);
