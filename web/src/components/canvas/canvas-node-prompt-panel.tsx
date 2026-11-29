import { Modal } from "antd";
import { Tooltip } from "@/components/ui/base/tooltip";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronDown, Link2, Maximize2, SlidersHorizontal } from "lucide-react";

<<<<<<< HEAD
import { ModelPicker } from "@/components/model-picker";
import { channelHasGenerationCredential, modelOptionName, resolveModelChannel, selectableModelsByCapability, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { buildGenerationConfig as buildNodeConfig, buildCanvasGenerationRequirements } from "@/lib/canvas/canvas-generation-config";
import { defaultComfyUIModelOption, encodeComfyUIModelOption, isComfyUIModelOption, listComfyUIModelOptions, parseComfyUIModelOption } from "@/lib/canvas/comfyui-model-option";
import { resolveCanvasWorkflowProvider } from "@/lib/canvas/canvas-workflow";
=======
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { modelOptionName, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { buildGenerationConfig as buildNodeConfig, canvasVideoOperationPreference } from "@/lib/canvas/canvas-generation-config";
>>>>>>> upstream/main
import { PROMPT_EDITOR_VIEWPORT_MARGIN } from "@/lib/canvas/canvas-prompt-editor-size";
import { modelCapabilityConfigFor } from "@/lib/model-capabilities";
import { canvasThemes } from "@/lib/canvas-theme";
import { declaredOrOmniVideoCapability, hasDeclaredModelCapability, isBeefTVModelRoute, mergedImageCapabilityConfig, resolveVideoOperation } from "@/lib/model-selection";
import { isMidjourneyImageModel, syncMidjourneySizeFromPromptChange } from "@/lib/midjourney-image";
import { useActiveTheme } from "@/stores/canvas/use-canvas-theme-store";
import { CanvasPromptFontControl } from "./canvas-prompt-font-control";
import { DEFAULT_PROMPT_FONT_SIZE, useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { isNodeRegenerateBlocked } from "@/lib/task-outcome";
import { CanvasPresetPicker, type CanvasPromptPreset } from "./canvas-preset-picker";
import { CanvasPromptOptimizerDrawer } from "./canvas-prompt-optimizer-drawer";
import { CanvasNodeType, type CanvasConnection, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata, type CanvasWorkspaceMode } from "@/types/canvas";
import { autoMentionCanvasResourceReferences, buildCanvasResourceReferences, type CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { useAssetStore } from "@/stores/use-asset-store";
import { getCanvasNodePromptSelection, insertCanvasResourceMentionAtSelection, setCanvasNodePromptSelection, useCanvasPickConnectStore } from "@/lib/canvas/canvas-text-mention";
import { resolveVideoReferenceCapabilities, resolveVideoReferenceModeState, stripPromptFirstFrameClauses } from "@/lib/canvas/video-reference-mode";
import { syncActiveClientPlugins } from "@/lib/plugins/plugin-client-loader";
import { usePluginSlot } from "@/lib/plugins/slot-registry";
import { useResolvedCanvasResourceReferences } from "./use-resolved-canvas-resource-references";
import { useCanvasReferenceCheck } from "./canvas-reference-feedback";
import type { CanvasReferenceAction } from "@/lib/canvas/canvas-reference-issues";
import { VideoReferenceModeSwitch } from "./canvas-node-reference-shelf";
import { CanvasNodePromptFooterControls, useCanvasNodeGenerationPreview } from "./canvas-node-prompt-panel-controls";
import {
    CanvasNodePromptAudioStrip,
    CanvasNodePromptComposerHeader,
    CanvasNodePromptEditorSection,
    CanvasNodePromptVideoToolsSection,
    defaultMode,
} from "./canvas-node-prompt-sections";
import {
    PROMPT_EDITOR_MODAL_DEFAULT_HEIGHT,
    PROMPT_EDITOR_MODAL_DEFAULT_WIDTH,
    PROMPT_EDITOR_MODAL_WIDTH,
    PROMPT_REFERENCE_SHELF_HEIGHT,
    PromptModalResizeHandle,
    clampExpandedModalSize,
    clampPromptHeight,
    estimatePromptContentHeight,
    promptEditorBounds,
} from "./canvas-prompt-resize-handles";

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    config?: AiConfig;
    projectId: string;
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeMetadata>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onOpenGenerationHistory?: () => void;
    onCreateGenerationReplacement?: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    onAddReference?: (nodeId: string, reference: CanvasResourceReference) => CanvasResourceReference | undefined;
    onRemoveReference?: (nodeId: string, reference: CanvasResourceReference) => void;
    onReorderReferences?: (nodeId: string, orderedNodeIds: string[]) => void;
    onReplaceReference?: (nodeId: string, oldReference: CanvasResourceReference, sourceNodeId: string) => void;
    onReplaceReferenceFiles?: (nodeId: string, oldReference: CanvasResourceReference, files: File[]) => void;
    referenceNodes?: CanvasNodeData[];
    referenceConnections?: CanvasConnection[];
    onLocateReferenceNode?: (nodeId: string) => void;
    onClose?: () => void;
    onNodeMouseDown?: (event: ReactPointerEvent, nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
    workspaceMode?: CanvasWorkspaceMode;
};

export function CanvasNodePromptPanel({ config: configProp, projectId, node, isRunning, onPromptChange, onConfigChange, onGenerate, onOpenGenerationHistory, onCreateGenerationReplacement, mentionReferences = [], onAddReference, onRemoveReference, onReorderReferences, onReplaceReference, onReplaceReferenceFiles, referenceNodes = [node], referenceConnections = [], onLocateReferenceNode, onClose, onNodeMouseDown, onImageSettingsOpenChange, workspaceMode = "professional" }: CanvasNodePromptPanelProps) {
    const effectiveConfig = useEffectiveConfig();
    const globalConfig = configProp || effectiveConfig;
    const themeName = useActiveTheme();
    const theme = canvasThemes[themeName];
    const preferredFontSize = useCreationPreferencesStore((state) => state.preferences.promptFontSize);
    const promptFontSize = preferredFontSize ?? DEFAULT_PROMPT_FONT_SIZE;
    const expandedFontSize = promptFontSize;
    useEffect(() => {
        syncActiveClientPlugins();
    }, []);
    const promptActionEntries = usePluginSlot("canvas.promptActions");
    const promptOptimizerEntry = useMemo(
        () => promptActionEntries.find((entry) => Boolean(entry.payload.optimizer) || entry.payload.id === "prompt-optimizer"),
        [promptActionEntries],
    );
    const promptOptimizerProvider = promptOptimizerEntry?.payload.optimizer ?? null;
    const simpleMode = workspaceMode === "simple";
    const mode = defaultMode(node.type);
    const autoLinkLabel = mode === "image" || mode === "video" || mode === "audio" ? "AutoLink" : "引用";
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = node.type === CanvasNodeType.Image && Boolean(node.metadata?.content);
    const savedPrompt = node.metadata?.composerContent ?? node.metadata?.prompt ?? "";
    const [prompt, setPrompt] = useState(savedPrompt);
    const [presetOpen, setPresetOpen] = useState(false);
    const [expandedPresetOpen, setExpandedPresetOpen] = useState(false);
    const [expandedPromptOpen, setExpandedPromptOpen] = useState(false);
    const [expandedModalRendered, setExpandedModalRendered] = useState(false);
    const [expandedModalSize, setExpandedModalSize] = useState<{ width: number; height: number } | null>(null);
    const expandedModalRef = useRef<HTMLDivElement>(null);
    const [promptContentHeight, setPromptContentHeight] = useState(() => estimatePromptContentHeight(savedPrompt, false));
    const [expandedPromptContentHeight, setExpandedPromptContentHeight] = useState(() => estimatePromptContentHeight(savedPrompt, true));
    const [manualPromptHeight, setManualPromptHeight] = useState<number | null>(null);
    const [paramsExpanded, setParamsExpanded] = useState(false); // #98 决策2：B区参数区折叠状态（手风琴）
    const [promptOptimizerOpen, setPromptOptimizerOpen] = useState(false);
    const [autoLinkEnabled, setAutoLinkEnabled] = useState(true);
    const pickConnectTargetNodeId = useCanvasPickConnectStore((state) => state.pickConnectTargetNodeId);
    const togglePickConnectTargetNodeId = useCanvasPickConnectStore((state) => state.togglePickConnectTargetNodeId);
    const pickConnectActive = pickConnectTargetNodeId === node.id;
    const allMentionReferences = useMemo(() => {
        if (referenceNodes.length <= 1) return mentionReferences;
        const existingNodeIds = new Set(mentionReferences.map((item) => item.nodeId).filter(Boolean));
        const unconnected = buildCanvasResourceReferences(referenceNodes, referenceConnections).filter(
            (item) => item.kind !== "skill" && item.nodeId && item.nodeId !== node.id && !existingNodeIds.has(item.nodeId),
        );
        return unconnected.length ? [...mentionReferences, ...unconnected] : mentionReferences;
    }, [mentionReferences, node.id, referenceConnections, referenceNodes]);
    const resolvedMentionReferences = useResolvedCanvasResourceReferences(allMentionReferences, { projectId });
    const referenceCheck = useCanvasReferenceCheck(node.id, prompt, resolvedMentionReferences, referenceNodes, referenceConnections);
    const [referenceAction, setReferenceAction] = useState<CanvasReferenceAction | null>(null);
    const [caretRequest, setCaretRequest] = useState<{ offset: number; key: number } | null>(null);
    const promptSelectionRef = useRef<{ start: number; end: number } | null>(null);
    const missingSubmissionIdentity = ["submitting", "unknown"].includes(node.metadata?.generationSubmissionState || "") && !node.metadata?.taskId && !node.metadata?.taskClientOperationId?.trim();
    const needsRecoverySection = missingSubmissionIdentity || (!isRunning && isNodeRegenerateBlocked(node.metadata));
    const assets = useAssetStore((state) => state.assets);
    const activeReferences = useMemo(() => resolvedMentionReferences.filter((item) => item.active && item.kind !== "skill"), [resolvedMentionReferences]);
    const preview = useCanvasNodeGenerationPreview({
        globalConfig,
        node,
        mode,
        prompt,
        referenceNodes,
        referenceConnections,
        assets,
        simpleMode,
        isRunning,
    });
<<<<<<< HEAD
    const config = buildNodeConfig(globalConfig, node, mode, requirements);
    const availableModels = selectableModelsByCapability(config, mode);
    const hasSelectableModels = availableModels.length > 0 || listComfyUIModelOptions(globalConfig, mode).length > 0;
    const pickerModelValue = resolveNodeModelPickerValue(globalConfig, node, mode, config.model);
    // 下拉已默认到本机 ComfyUI 时，把工作流写回节点元数据，生成路径不再误判成云端模型而去跳设置。
    useEffect(() => {
        if (mode === "text" || mode === "audio") return;
        const workflowId = parseComfyUIModelOption(pickerModelValue);
        if (!workflowId) return;
        if (node.metadata?.workflowProvider === "comfyui" && node.metadata?.comfyUIWorkflowId?.trim() === workflowId) return;
        if (node.metadata?.model?.trim() && resolveCanvasWorkflowProvider(node.metadata) === "model") return;
        onConfigChange(node.id, {
            model: undefined,
            workflowProvider: "comfyui",
            workflowTitle: "本机 ComfyUI",
            comfyUIWorkflowId: workflowId,
            runningHubWorkflowId: undefined,
            runningHubWorkflowKind: undefined,
            workflowParameters: node.metadata?.workflowParameters || {},
        });
    }, [mode, node.id, node.metadata?.comfyUIWorkflowId, node.metadata?.model, node.metadata?.workflowParameters, node.metadata?.workflowProvider, onConfigChange, pickerModelValue]);
    const resolvedRequirements: ModelRequirements = {
        ...requirements,
        options: modelRequestOptions(config, mode),
        videoSeconds: mode === "video" ? config.videoSeconds : undefined,
    };
    const promptOptimizerProvider = useMemo(() => {
        if (!promptOptimizerEnabled || !promptOptimizerInstallation || !promptOptimizerPlugin.createPromptOptimizer) return null;
        return promptOptimizerPlugin.createPromptOptimizer(createPluginHostContext(promptOptimizerPlugin, promptOptimizerInstallation, globalConfig));
    }, [globalConfig, promptOptimizerEnabled, promptOptimizerInstallation]);
    const priceChannel = resolveModelChannel(config, config.model);
=======
    const { config, requirements, priceChannel, currentModelCompatibilityError, livePreflightError } = preview;
>>>>>>> upstream/main
    const activeReferenceCount = activeReferences.length;
    const videoFrameOptions = useMemo(() => resolvedMentionReferences.filter((item) => item.active && item.kind === "image").map((item) => ({ nodeId: item.nodeId, label: item.label, title: item.title, previewUrl: item.previewUrl })), [resolvedMentionReferences]);
    const isBeefTVRoute = isBeefTVModelRoute(config.model, config);
    const videoProfile = mode === "video" ? modelCapabilityConfigFor(config, config.model).video : undefined;
    const preferredReferenceMode = useCreationPreferencesStore((state) => state.preferences.videoReferenceMode ?? "all");
    const effectiveVideoOperation = mode === "video" && requirements.input
        ? resolveVideoOperation(
              requirements.input,
              canvasVideoOperationPreference(config, node, requirements.input, preferredReferenceMode),
              declaredOrOmniVideoCapability(config, config.model),
              {
                  hasExplicitFrame: Boolean(
                      node.metadata?.videoStartFrameNodeId ||
                          node.metadata?.videoEndFrameNodeId ||
                          node.metadata?.videoMiddleFrameNodeId,
                  ),
              },
          )
        : undefined;
    const {
        endFrameSupported,
        referenceVideoSupported,
        maxFrameAudios,
        middleFrameSupport,
        middleFrameSupported,
        referenceOrderSupported,
        controlsSupported,
        preferReferenceMode,
    } = mode === "video"
        ? resolveVideoReferenceCapabilities(config.model, videoProfile, hasDeclaredModelCapability(config, config.model, "video"), isBeefTVRoute)
        : {
              endFrameSupported: false,
              referenceVideoSupported: false,
              maxFrameAudios: 0,
              middleFrameSupport: "unsupported" as const,
              middleFrameSupported: false,
              referenceOrderSupported: false,
              controlsSupported: false,
              preferReferenceMode: false,
          };
    const hasVisualOrVideoReference = activeReferences.some((item) => item.kind === "image" || item.kind === "character" || item.kind === "video");
    const videoModeState = useMemo(() => {
        if (mode !== "video" || simpleMode || !hasVisualOrVideoReference || ["extend", "inpaint"].includes(effectiveVideoOperation || "")) return undefined;
        return resolveVideoReferenceModeState({
            metadata: node.metadata,
            preferredMode: effectiveVideoOperation === "reference_to_video" ? "all" : undefined,
            references: resolvedMentionReferences,
            endFrameSupported,
            referenceVideoSupported,
            maxFrameAudios,
            preferReferenceMode,
            prompt,
        });
    }, [effectiveVideoOperation, endFrameSupported, hasVisualOrVideoReference, maxFrameAudios, mode, node.metadata, preferReferenceMode, prompt, referenceVideoSupported, resolvedMentionReferences, simpleMode]);
    const videoReferenceInputs = useMemo(() => activeReferences.flatMap((reference) => reference.kind === "skill" ? [] : [{ nodeId: reference.nodeId, type: reference.kind, title: reference.title }]), [activeReferences]);
    const selectedVideoFrames = [node.metadata?.videoStartFrameNodeId, node.metadata?.videoEndFrameNodeId, node.metadata?.videoMiddleFrameNodeId];
    const hasReferenceOrder = referenceOrderSupported && videoReferenceInputs.some((input) => ["image", "character", "video", "audio"].includes(input.type) && !selectedVideoFrames.includes(input.nodeId));
    const hasVideoPromptTools = mode === "video" && !simpleMode && ((middleFrameSupported && videoFrameOptions.length > 0) || hasReferenceOrder);
    const renderVideoPromptTools = () => (
        <CanvasNodePromptVideoToolsSection
            node={node}
            middleFrameSupported={middleFrameSupported}
            endFrameSupported={endFrameSupported}
            referenceOrderSupported={referenceOrderSupported}
            videoFrameOptions={videoFrameOptions}
            videoReferenceInputs={videoReferenceInputs}
            referenceSummary={requirements.input}
            onConfigChange={onConfigChange}
        />
    );
    const monochromeAccent = theme.node.activeStroke;
    const composerTokens = {
        "--canvas-composer-surface": theme.node.panel,
        "--canvas-composer-control-surface": theme.toolbar.itemHover,
        "--canvas-composer-control-hover": theme.toolbar.activeBg,
        "--canvas-composer-shadow": theme.node.shadow,
        "--cn-text": theme.node.text,
    } as CSSProperties;
    const composerSurfaceStyle = {
        ...composerTokens,
        background: theme.node.panel,
        color: theme.node.text,
        boxShadow: theme.node.shadow,
    } as CSSProperties;
    const promptBounds = promptEditorBounds(false, activeReferenceCount > 0, promptFontSize);
    const expandedPromptBounds = promptEditorBounds(true, activeReferenceCount > 0, expandedFontSize);
    const composerHeight = clampPromptHeight(manualPromptHeight ?? promptContentHeight + (activeReferenceCount ? PROMPT_REFERENCE_SHELF_HEIGHT : 0), promptBounds);
    const expandedComposerHeight = clampPromptHeight(expandedPromptContentHeight + (activeReferenceCount ? PROMPT_REFERENCE_SHELF_HEIGHT : 0), expandedPromptBounds);
    const measureExpandedModalSize = () => {
        const rect = expandedModalRef.current?.getBoundingClientRect();
        if (!rect?.width || !rect.height) return { width: PROMPT_EDITOR_MODAL_DEFAULT_WIDTH, height: PROMPT_EDITOR_MODAL_DEFAULT_HEIGHT };
        return { width: Math.round(rect.width), height: Math.round(rect.height) };
    };
    const canExpandPrompt = mode === "image" || mode === "video";
    const canOptimizePrompt = Boolean(promptOptimizerProvider) && canExpandPrompt;
    const isPortraitTexture = mode === "image" && Boolean(node.metadata?.portraitTexture);
    const autoMentionedPrompt = useMemo(() => autoMentionCanvasResourceReferences(prompt, resolvedMentionReferences), [prompt, resolvedMentionReferences]);
    const canAutoMention = autoMentionedPrompt !== prompt;

    useEffect(() => {
        setPrompt(savedPrompt);
    }, [node.id, savedPrompt]);

    useEffect(() => {
        setReferenceAction(null);
        setCaretRequest(null);
        promptSelectionRef.current = null;
        setCanvasNodePromptSelection(node.id, null);
        setExpandedPromptOpen(false);
        setExpandedPresetOpen(false);
        setExpandedModalSize(null);
        setPromptContentHeight(estimatePromptContentHeight(savedPrompt, false));
        setExpandedPromptContentHeight(estimatePromptContentHeight(savedPrompt, true));
        setManualPromptHeight(null);
        return () => {
            setCanvasNodePromptSelection(node.id, null);
            if (useCanvasPickConnectStore.getState().pickConnectTargetNodeId === node.id) {
                useCanvasPickConnectStore.getState().setPickConnectTargetNodeId(null);
            }
        };
    }, [node.id]);

    useEffect(() => {
        if (!expandedPromptOpen) return;
        const constrainSize = () => setExpandedModalSize((size) => {
            if (!size) return size;
            const next = clampExpandedModalSize(size);
            return next.width === size.width && next.height === size.height ? size : next;
        });
        constrainSize();
        window.addEventListener("resize", constrainSize);
        return () => window.removeEventListener("resize", constrainSize);
    }, [expandedPromptOpen]);

    const skillReferences = useMemo(() => resolvedMentionReferences.filter((item) => item.kind === "skill"), [resolvedMentionReferences]);

    const updatePrompt = (value: string) => {
        const previousPrompt = prompt;
        setPrompt(value);
        onPromptChange(node.id, value);
        const patch: Partial<CanvasNodeMetadata> = {};
        if (node.metadata?.generationPreflightError) patch.generationPreflightError = undefined;
        if (mode === "image" && isMidjourneyImageModel(config.model)) {
            const presets = mergedImageCapabilityConfig(config, config.model).size.presets;
            const syncedSize = syncMidjourneySizeFromPromptChange(previousPrompt, value, config.size, presets);
            if (syncedSize) patch.size = syncedSize;
        }
        if (Object.keys(patch).length) onConfigChange(node.id, patch);
        if (/(^|\s)\/[\p{L}\p{N}_-]*$/u.test(value)) {
            if (expandedPromptOpen) setExpandedPresetOpen(true);
            else setPresetOpen(true);
        }
    };

    const applyPreset = (preset: CanvasPromptPreset) => {
        const withoutSlash = prompt.replace(/(^|\s)\/[\p{L}\p{N}_-]*$/u, "$1").trimEnd();
        updatePrompt(withoutSlash ? `${withoutSlash}\n${preset.prompt}` : preset.prompt);
    };

    const insertPromptReference = (reference: CanvasResourceReference) => {
        const selection = promptSelectionRef.current ?? getCanvasNodePromptSelection(node.id);
        const inserted = insertCanvasResourceMentionAtSelection(prompt, reference, selection);
        const nextSelection = { start: inserted.cursor, end: inserted.cursor };
        promptSelectionRef.current = nextSelection;
        setCanvasNodePromptSelection(node.id, nextSelection);
        updatePrompt(inserted.prompt);
        setCaretRequest({ offset: inserted.cursor, key: Date.now() });
    };

    const submit = () => {
        const text = prompt.trim();
        if (!text || isRunning || currentModelCompatibilityError || livePreflightError) return false;
        if (referenceCheck.issues.length) {
            setReferenceAction({ type: "locate", token: referenceCheck.issues[0].token, key: Date.now() });
            return false;
        }
        onGenerate(node.id, mode, text);
        return true;
    };

    const submitExpandedPrompt = () => {
        if (submit()) {
            setExpandedPresetOpen(false);
            setExpandedPromptOpen(false);
        }
    };

    const handleSelectVideoReferenceMode = (nextMode: "frames" | "all") => {
        if (nextMode === "frames" && videoModeState?.promptFirstFrameNodeId) {
            updatePrompt(stripPromptFirstFrameClauses(prompt));
        }
    };

    const renderComposerHeader = (expanded: boolean) => (
        <CanvasNodePromptComposerHeader
            expanded={expanded}
            node={node}
            mode={mode}
            config={config}
            prompt={prompt}
            isRunning={isRunning}
            isPortraitTexture={isPortraitTexture}
            activeReferences={activeReferences}
            monochromeAccent={monochromeAccent}
            theme={theme}
            videoModeState={videoModeState}
            promptActionEntries={promptActionEntries}
            canOptimizePrompt={canOptimizePrompt}
            canExpandPrompt={canExpandPrompt}
            onNodeMouseDown={onNodeMouseDown}
            onConfigChange={onConfigChange}
            onSelectVideoReferenceMode={handleSelectVideoReferenceMode}
            onUpdatePrompt={updatePrompt}
            onOpenOptimizer={() => setPromptOptimizerOpen(true)}
            onExpandPrompt={() => setExpandedPromptOpen(true)}
            onClose={onClose}
        />
    );

    const renderComposerControls = (expanded: boolean) => (
        <CanvasNodePromptFooterControls
            expanded={expanded}
            simpleMode={simpleMode}
            mode={mode}
            node={node}
            globalConfig={globalConfig}
            preview={preview}
            presetControl={
                <CanvasPresetPicker
                    mode={mode}
                    skillReferences={skillReferences}
                    open={expanded ? expandedPresetOpen : presetOpen}
                    onOpenChange={expanded ? setExpandedPresetOpen : setPresetOpen}
                    onSelect={applyPreset}
                    currentPrompt={prompt}
                    appearance="quiet"
                    compact
                />
<<<<<<< HEAD
                {renderSubmitButton(expanded)}
            </div>
        ) : (
            <div className="canvas-node-composer-footer">
                <div className={expanded ? "min-w-0 flex-1" : "canvas-node-composer-model"}>
                    {hasSelectableModels ? (
                    <ModelPicker
                        className="!h-7 !w-full !min-w-0 !text-[var(--fs-tiny)] !font-normal [&_img]:!size-3 [&_.lucide]:!size-3"
                        fullWidth
                        config={config}
                        value={pickerModelValue}
                        onChange={(model) => {
                            const workflowId = parseComfyUIModelOption(model);
                            if (workflowId) {
                                onConfigChange(node.id, {
                                    model: undefined,
                                    workflowProvider: "comfyui",
                                    workflowTitle: "本机 ComfyUI",
                                    comfyUIWorkflowId: workflowId,
                                    runningHubWorkflowId: undefined,
                                    runningHubWorkflowKind: undefined,
                                    workflowParameters: {},
                                });
                                return;
                            }
                            const patch = {
                                ...(mode === "image" ? { model, ...defaultImageParamsForModel(config, model) } : { model }),
                                workflowProvider: "model" as const,
                                workflowTitle: undefined,
                                comfyUIWorkflowId: undefined,
                                runningHubWorkflowId: undefined,
                                runningHubWorkflowKind: undefined,
                                workflowParameters: {},
                            };
                            if (mode === "image" || mode === "video") {
                                const nextConfig = buildNodeConfig(globalConfig, { ...node, metadata: { ...node.metadata, ...patch } }, mode, { ...requirements, options: undefined });
                                if (mode === "image") rememberImageSettings({ model: nextConfig.model, ratio: nextConfig.size, quality: nextConfig.quality, count: nextConfig.count, transparentBackground: nextConfig.transparentBackground });
                                else rememberVideoSettings({ model: nextConfig.model, ratio: nextConfig.size, seconds: nextConfig.videoSeconds, videoQuality: nextConfig.vquality, generateAudio: nextConfig.videoGenerateAudio, watermark: nextConfig.videoWatermark });
                            }
                            onConfigChange(node.id, patch);
                        }}
                        capability={mode}
                        requirements={resolvedRequirements}
                        onMissingConfig={() => {
                            if (listComfyUIModelOptions(globalConfig, mode).length) return;
                            navigateToSettings({ section: "channels", continueCreation: true });
                        }}
                        variant="creation"
                        showConfiguredModelName
                    />
                    ) : (
                        <button
                            type="button"
                            className="canvas-composer-model-picker flex !h-7 w-full min-w-0 items-center px-2 text-left !text-[var(--fs-tiny)] !font-normal"
                            aria-label="暂无模型可用，连接内置算力"
                            title="暂无模型可用，连接内置算力"
                            onClick={() => navigateToSettings({ section: "channels", continueCreation: true })}
                        >
                            <span className="truncate">暂无模型可用，连接内置算力</span>
                        </button>
                    )}
                </div>
                <div className="ml-auto flex min-w-0 shrink-0 items-center gap-1">
                    <ReferenceToolsPopover
                        canAutoMention={canAutoMention}
                        autoLinkEnabled={autoLinkEnabled}
                        onAutoMention={() => updatePrompt(autoMentionedPrompt)}
                        onAutoLinkEnabledChange={setAutoLinkEnabled}
                        accent={monochromeAccent}
                        compact={!expanded}
                        label={autoLinkLabel}
                    />
                    {mode === "text" ? (
                        <Tooltip title={`文本生成份数（默认 1，可在生成配置中调整）`}>
                            <InputNumber
                                size="small"
                                min={1}
                                max={15}
                                value={Math.max(1, Math.min(15, Math.floor(Math.abs(Number(node.metadata?.textCount) || 1))))}
                                onChange={(value) => onConfigChange(node.id, { textCount: Math.max(1, Math.min(15, Math.floor(Math.abs(Number(value)) || 1))) })}
                                aria-label="文本生成份数"
                                className="!w-14 !h-7 [&_.ant-input-number-input]:!text-[var(--fs-tiny)]"
                            />
                        </Tooltip>
                    ) : mode === "image" ? (
                        // 图片模式下，显示相机配置与镜头配置
                        <>
                            <CanvasCameraControlPopover
                                cameraControl={node.metadata?.cameraControl}
                                onCameraControlChange={(options) => onConfigChange(node.id, { cameraControl: options })}
                                theme={theme}
                                compact={!expanded}
                            />
                            <CanvasImageSettingsPopover
                                config={config}
                                placement={expanded ? "topRight" : "topLeft"}
                                buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                                onConfigChange={(key, value) => {
                                    rememberImageSettings(imagePreferencePatch(key, value));
                                    onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value });
                                }}
                                onMissingConfig={() => navigateToSettings({ continueCreation: true })}
                                onOpenChange={expanded ? undefined : onImageSettingsOpenChange}
                            />
                        </>
                    ) : mode === "video" ? (
                        <>
                            <CanvasCameraControlPopover
                                cameraControl={node.metadata?.cameraControl}
                                onCameraControlChange={(cameraControl) => onConfigChange(node.id, { cameraControl })}
                                theme={theme}
                                compact={!expanded}
                                label="运镜"
                            />
                            <CanvasVideoSettingsPopover
                                config={config}
                                taskConstraints={videoSettingsConstraints(config, {
                                    imageCount: requirements.input?.imageCount,
                                    characterCount: requirements.input?.characterCount,
                                    videoCount: requirements.input?.videoCount,
                                    audioCount: requirements.input?.audioCount,
                                }, node.metadata)}
                                buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                                onConfigChange={(key, value) => {
                                    rememberVideoSettings(videoPreferencePatch(key, value));
                                    onConfigChange(node.id, videoConfigPatch(key, value));
                                }}
                            >
                                {h3Model ? <><CanvasH3Controls model={config.model} value={node.metadata?.videoH3Options} onChange={(videoH3Options) => onConfigChange(node.id, { videoH3Options })} /><CanvasH3UnsupportedFrames model={config.model} metadata={node.metadata} onChange={(patch) => onConfigChange(node.id, patch)} /></> : (requirements.input?.videoCount || 0) > 0 && (modelCapabilityConfigFor(config, config.model).video?.operations.includes("extend") || modelCapabilityConfigFor(config, config.model).video?.operations.includes("inpaint")) ? (
                                    <div className="space-y-1.5 border-t pt-2.5" style={{ borderColor: theme.toolbar.border }}>
                                        <div className="text-[var(--fs-tiny)] font-semibold" style={{ color: theme.node.muted }}>参考视频模式</div>
                                        <div className="grid grid-cols-3 gap-1.5">
                                            {([
                                                { value: undefined, label: "参考生成" },
                                                { value: "extend", label: "视频续写" },
                                                { value: "inpaint", label: "视频局部修改" },
                                            ] as const).map((item) => {
                                                const active = (node.metadata?.videoEditOperation || undefined) === item.value;
                                                return (
                                                    <button
                                                        key={item.label}
                                                        type="button"
                                                        className="h-8 cursor-pointer rounded-md px-1.5 text-[var(--fs-label)] font-medium transition-colors"
                                                        style={{ background: active ? theme.toolbar.activeBg : theme.toolbar.itemHover, color: theme.node.text }}
                                                        onMouseDown={(event) => event.stopPropagation()}
                                                        onClick={() => onConfigChange(node.id, { videoEditOperation: item.value, size: item.value ? "adaptive" : node.metadata?.size })}
                                                    >
                                                        {item.label}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ) : null}
                            </CanvasVideoSettingsPopover>
                        </>
                    ) : mode === "audio" ? (
                        <CanvasAudioSettingsPopover
                            config={config}
                            buttonClassName="canvas-node-composer-settings-trigger [&>span]:min-w-0 [&_.lucide]:!size-3"
                            onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))}
                        />
                    ) : null}
                    {renderSubmitButton(expanded)}
                </div>
            </div>
        );
=======
            }
            activeReferenceCount={activeReferenceCount}
            canAutoMention={canAutoMention}
            autoLinkEnabled={autoLinkEnabled}
            autoLinkLabel={autoLinkLabel}
            pickConnectActive={pickConnectActive}
            isRunning={isRunning}
            controlsSupported={controlsSupported}
            middleFrameSupported={middleFrameSupport !== "unsupported"}
            endFrameSupported={endFrameSupported}
            theme={theme}
            onAutoMention={() => updatePrompt(autoMentionedPrompt)}
            onAutoLinkEnabledChange={setAutoLinkEnabled}
            onTogglePickConnect={() => togglePickConnectTargetNodeId(node.id)}
            onConfigChange={onConfigChange}
            onImageSettingsOpenChange={onImageSettingsOpenChange}
            onSubmit={() => (expanded ? submitExpandedPrompt() : submit())}
        />
    );
>>>>>>> upstream/main

    const renderPromptEditor = (expanded: boolean, fill = false) => (
        <CanvasNodePromptEditorSection
            expanded={expanded}
            fill={fill}
            bounds={expanded ? expandedPromptBounds : promptBounds}
            height={expanded ? expandedComposerHeight : composerHeight}
            fontSize={expanded ? expandedFontSize : promptFontSize}
            node={node}
            mode={mode}
            config={config}
            prompt={prompt}
            theme={theme}
            videoModeState={videoModeState}
            resolvedMentionReferences={resolvedMentionReferences}
            referenceCheck={referenceCheck}
            expandedPromptOpen={expandedPromptOpen}
            referenceAction={referenceAction}
            caretRequest={caretRequest}
            autoLinkEnabled={autoLinkEnabled}
            hasImageContent={hasImageContent}
            hasTextContent={hasTextContent}
            currentModelCompatibilityError={currentModelCompatibilityError}
            livePreflightError={livePreflightError}
            needsRecoverySection={needsRecoverySection}
            onReferenceActionChange={setReferenceAction}
            onSelectionChange={(range) => {
                promptSelectionRef.current = range;
            }}
            onInsertReference={insertPromptReference}
            onRemoveReference={onRemoveReference}
            onReorderReferences={onReorderReferences}
            onReplaceReference={onReplaceReference}
            onReplaceReferenceFiles={onReplaceReferenceFiles}
            onAddReference={onAddReference}
            onConfigChange={onConfigChange}
            onUpdatePrompt={updatePrompt}
            onContentSizeChange={expanded ? setExpandedPromptContentHeight : setPromptContentHeight}
            onManualResize={setManualPromptHeight}
            onLocateReferenceNode={onLocateReferenceNode}
            onOpenGenerationHistory={onOpenGenerationHistory}
            onCreateGenerationReplacement={onCreateGenerationReplacement}
        />
    );

    const renderVideoToolStrip = () => (
        mode === "audio" ? (
            <CanvasNodePromptAudioStrip
                canAutoMention={canAutoMention}
                autoLinkEnabled={autoLinkEnabled}
                onAutoMention={() => updatePrompt(autoMentionedPrompt)}
                onAutoLinkEnabledChange={setAutoLinkEnabled}
                accent={monochromeAccent}
            />
        ) : null
    );

    return (
        <CanvasPromptOptimizerDrawer
            open={promptOptimizerOpen}
            prompt={prompt}
            generationMode={mode === "image" || mode === "video" ? mode : "image"}
            targetModel={modelOptionName(config.model) || config.model}
            targetProtocol={priceChannel.modelProfiles?.find((item) => item.model === modelOptionName(config.model))?.protocol || priceChannel.interfaceType}
            config={globalConfig}
            optimizerModel={globalConfig.textModel}
            references={activeReferences}
            provider={promptOptimizerProvider}
            onClose={() => setPromptOptimizerOpen(false)}
            onApply={(nextPrompt) => updatePrompt(nextPrompt)}
        >
            <div
                className="canvas-node-composer canvas-node-composer--libtv canvas-node-composer-type"
                style={composerSurfaceStyle}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onWheel={(event) => event.stopPropagation()}
            >
                {renderComposerHeader(false)}

                {renderVideoToolStrip()}

                <div className="canvas-node-composer-prompt-tools">
                    {videoModeState ? (
                        <div className="mr-auto flex min-w-0 items-center">
                            <VideoReferenceModeSwitch state={videoModeState} theme={theme} onSelectMode={handleSelectVideoReferenceMode} onChange={(patch) => onConfigChange(node.id, patch)} />
                        </div>
                    ) : null}
                    <Tooltip title={pickConnectActive ? "正在点选连线引用（点击画布节点自动连线并插入 @引用，按 Esc 退出）" : "点选连线引用（或按住 Option/Alt 点击画布节点）"}>
                        <button
                            type="button"
                            aria-pressed={pickConnectActive}
                            aria-label="点选连线引用"
                            className="canvas-node-composer-header-action inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5"
                            style={pickConnectActive ? { background: monochromeAccent, color: theme.canvas.background } : undefined}
                            onClick={() => togglePickConnectTargetNodeId(node.id)}
                        >
                            <Link2 className="size-3" />
                            <span className="font-medium">点选连线</span>
                        </button>
                    </Tooltip>
                    <CanvasPromptFontControl />
                    {canExpandPrompt ? <button type="button" className="canvas-node-composer-header-action grid size-6 place-items-center rounded-md" onClick={() => setExpandedPromptOpen(true)} aria-label="放大编辑提示词" title="放大编辑提示词"><Maximize2 className="size-3" /></button> : null}
                </div>

                {renderPromptEditor(false)}

                {/* B区 参数区（对应 #98 决策2：默认折叠，手风琴展开）*/}
                {hasVideoPromptTools ? (
                    <div className="canvas-node-composer-parameters overflow-hidden">
                        <button
                            type="button"
                            className="canvas-node-composer-parameters-toggle flex w-full items-center gap-1.5 rounded-[var(--r-md)] px-2 py-1 font-medium transition-colors"
                            style={{ color: theme.node.muted }}
                            onClick={() => setParamsExpanded(!paramsExpanded)}
                            aria-expanded={paramsExpanded}
                            aria-label={paramsExpanded ? "收起参数" : "展开参数"}
                        >
                            <SlidersHorizontal className="size-3" strokeWidth={1.8} />
                            <span className="flex-1 text-left">参数</span>
                            <ChevronDown className={`size-3 transition-transform duration-200 ${paramsExpanded ? "rotate-180" : ""}`} strokeWidth={1.8} />
                        </button>
                        {paramsExpanded ? (
                            <div className="pt-1">
                                {renderVideoPromptTools()}
                            </div>
                        ) : null}
                    </div>
                ) : null}

                {renderComposerControls(false)}

                <Modal
                    className="canvas-prompt-editor-modal"
                    open={expandedPromptOpen}
                    afterOpenChange={setExpandedModalRendered}
                    title={null}
                    footer={null}
                    centered
                    width={expandedModalSize ? expandedModalSize.width : PROMPT_EDITOR_MODAL_WIDTH}
                    style={{ maxWidth: `calc(100vw - ${PROMPT_EDITOR_VIEWPORT_MARGIN}px)` }}
                    destroyOnHidden
                    onCancel={() => {
                        setExpandedPresetOpen(false);
                        setExpandedPromptOpen(false);
                    }}
                    styles={{
                        container: { border: 0, borderRadius: "var(--canvas-composer-radius)", padding: 0, overflow: "hidden", background: theme.node.panel, boxShadow: theme.node.shadow },
                        body: { minHeight: 0, padding: 0 },
                    }}
                >
                    {expandedPromptOpen || expandedModalRendered ? (
                        <div ref={expandedModalRef} className="canvas-node-composer-type relative flex min-h-0 flex-col" style={{ ...composerTokens, color: theme.node.text, maxHeight: `calc(100dvh - ${PROMPT_EDITOR_VIEWPORT_MARGIN}px)`, ...(expandedModalSize ? { height: expandedModalSize.height } : null) }}>
                            <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
                                <div className="shrink-0 pr-8">{renderComposerHeader(true)}</div>
                                {renderPromptEditor(true, Boolean(expandedModalSize))}
                                {hasVideoPromptTools ? (
                                    <div className="canvas-node-composer-parameters shrink-0">
                                        {renderVideoPromptTools()}
                                    </div>
                                ) : null}
                                <div className="shrink-0">{renderComposerControls(true)}</div>
                            </div>
                            <PromptModalResizeHandle size={expandedModalSize} measure={measureExpandedModalSize} onResize={setExpandedModalSize} accent={theme.node.muted} />
                        </div>
                    ) : null}
                </Modal>
            </div>
        </CanvasPromptOptimizerDrawer>
    );
}

export { buildNodeConfig };
<<<<<<< HEAD

function cloudGenerationModelReady(config: AiConfig, model: string | undefined) {
    const trimmed = model?.trim() || "";
    if (!trimmed || isComfyUIModelOption(trimmed)) return false;
    const channel = resolveModelChannel(config, trimmed);
    return Boolean(channel?.baseUrl?.trim() && channelHasGenerationCredential(channel));
}

function resolveNodeModelPickerValue(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode, fallbackModel: string) {
    if (mode === "text" || mode === "audio") return fallbackModel;
    const provider = resolveCanvasWorkflowProvider(node.metadata);
    if (provider === "comfyui") {
        const workflowId = node.metadata?.comfyUIWorkflowId?.trim();
        if (workflowId) return encodeComfyUIModelOption(workflowId);
        return defaultComfyUIModelOption(globalConfig, mode) || fallbackModel;
    }
    // 节点已显式选过云端模型时保持该选择。
    if (node.metadata?.model?.trim()) return fallbackModel;
    // 全局默认视频/图片模型往往只是占位字符串；无可用凭据时改露本机 ComfyUI，避免下拉空态或点进去跳设置。
    if (cloudGenerationModelReady(globalConfig, fallbackModel)) return fallbackModel;
    return defaultComfyUIModelOption(globalConfig, mode) || fallbackModel;
}

function promptPlaceholder(mode: CanvasNodeGenerationMode, hasImageContent: boolean, hasTextContent: boolean) {
    if (mode === "video") return "描述你想要生成的画面内容，可用 @ 引用图片、视频、音频或角色";
    if (mode === "audio") return "描述你想要的音频效果，可用 @ 引用音频";
    if (mode === "image") return hasImageContent ? "输入新提示词，重新生成当前图片" : "描述要生成的图片内容";
    return hasTextContent ? "请输入你想要将本段文本修改成什么" : "请输入你想要生成的文本内容";
}

function imagePreferencePatch(key: keyof AiConfig, value: string) {
    if (key === "size") return { ratio: value };
    if (key === "quality") return { quality: value };
    if (key === "count") return { count: String(Number(value) || 1) };
    if (key === "transparentBackground") return { transparentBackground: value };
    return {};
}

function videoPreferencePatch(key: keyof AiConfig, value: string) {
    if (key === "size") return { ratio: value };
    if (key === "videoSeconds") return { seconds: value };
    if (key === "vquality") return { videoQuality: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoDraft") return { draft: value };
    return {};
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoDraft") return { draft: value };
    if (key === "videoReturnLastFrame") return { returnLastFrame: value };
    if (key === "videoArkPrivateAssetUpload") return { arkPrivateAssetUpload: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    if (key === "audioPitch") return { audioPitch: value };
    if (key === "audioVolume") return { audioVolume: value };
    return { audioInstructions: value };
}
=======
>>>>>>> upstream/main
