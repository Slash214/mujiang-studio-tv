<<<<<<< HEAD
import { channelHasGenerationCredential, resolveModelChannel, configuredModelMatchesCapability, defaultConfig, normalizeModelOptionValue, normalizeRunningHubCapability, type AiConfig, type WorkflowFieldMapping } from "@/stores/use-config-store";
=======
import { configuredModelMatchesCapability, defaultConfig, normalizeModelOptionValue, type AiConfig } from "@/stores/use-config-store";
>>>>>>> upstream/main
import { resolveAudioSpeechSettings } from "@/lib/audio-generation";
import { normalizeVideoDuration, normalizeVideoResolution } from "@/lib/video-generation-options";
import { modelCapabilityConfigFor, videoPrefersReferenceMode } from "@/lib/model-capabilities";
import { declaredOrOmniVideoCapability, modelRequestOptions, resolveCompatibleModel, resolveModelGenerationDefaults, resolveModelVideoBooleanOptions, type ModelGenerationDefaults, type ModelInputSummary, type ModelRequirements } from "@/lib/model-selection";
import { mediaGeneratorMetadata } from "@/lib/canvas/canvas-node-semantics";
<<<<<<< HEAD
import { resolveCanvasWorkflowProvider } from "@/lib/canvas/canvas-workflow";
import { pickComfyUIWorkflowForSlot, resolveWorkflowUsageSlot } from "@/lib/canvas/workflow-usage-slot";
import { useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
=======
import { savedVideoSettings, useCreationPreferencesStore } from "@/stores/use-creation-preferences-store";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata, type CanvasVideoReferenceMode } from "@/types/canvas";
>>>>>>> upstream/main

// Preview counts may reserve character images; resolved counts contain the actual
// representations. Callers choose their input summary for each validation stage.
export function buildCanvasGenerationRequirements(config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasGenerationMode, input: ModelInputSummary, preferredReferenceMode?: CanvasVideoReferenceMode): ModelRequirements {
    const requestedConfig = {
        ...config,
        size: node?.metadata?.size ?? config.size,
        quality: node?.metadata?.quality ?? config.quality,
        count: String(node?.metadata?.count ?? (mode === "image" ? config.canvasImageCount || config.count : config.count)),
        transparentBackground: node?.metadata?.transparentBackground ?? config.transparentBackground,
        videoSeconds: node?.metadata?.seconds ?? config.videoSeconds,
        vquality: node?.metadata?.vquality ?? config.vquality,
        videoGenerateAudio: node?.metadata?.generateAudio ?? config.videoGenerateAudio,
        videoWatermark: node?.metadata?.watermark ?? config.videoWatermark,
        videoDraft: node?.metadata?.draft ?? config.videoDraft,
        videoReturnLastFrame: node?.metadata?.returnLastFrame ?? config.videoReturnLastFrame,
        audioVoice: node?.metadata?.audioVoice ?? config.audioVoice,
        audioFormat: node?.metadata?.audioFormat ?? config.audioFormat,
        audioSpeed: node?.metadata?.audioSpeed ?? config.audioSpeed,
        audioPitch: node?.metadata?.audioPitch ?? config.audioPitch,
        audioVolume: node?.metadata?.audioVolume ?? config.audioVolume,
    };
    return resolvedCanvasGenerationRequirements(requestedConfig, node, mode, input, preferredReferenceMode);
}

export function supportsCanvasVideoReferenceModes(config: AiConfig, model: string) {
    const operations = declaredOrOmniVideoCapability(config, model)?.operations;
    return Boolean(operations?.includes("image_to_video") && operations.includes("reference_to_video"));
}

export function canvasVideoOperationPreference(config: AiConfig, node: CanvasNodeData | undefined, input: ModelInputSummary, preferredMode?: CanvasVideoReferenceMode, model = config.model) {
    const metadata = node?.metadata;
    if (metadata?.videoEditOperation) return metadata.videoEditOperation;
    const prefersReference = preferredMode === "all" || videoPrefersReferenceMode(declaredOrOmniVideoCapability(config, model));
    if (node?.type !== CanvasNodeType.Video || !prefersReference
        || metadata?.videoStartFrameNodeId || metadata?.videoEndFrameNodeId
        || !(input.imageCount || input.characterCount || input.videoCount)) return undefined;
    return supportsCanvasVideoReferenceModes(config, model) ? "reference_to_video" : undefined;
}

export function resolvedCanvasGenerationRequirements(config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasGenerationMode, input: ModelInputSummary, preferredReferenceMode?: CanvasVideoReferenceMode): ModelRequirements {
    const videoOperation = mode === "video"
        ? canvasVideoOperationPreference(config, node, input, preferredReferenceMode,
            resolveCanvasGenerationModel(config, node?.metadata?.model, mode)
            || resolveCanvasGenerationModel(config, config.videoModel, mode)
            || defaultConfig.videoModel)
        : node?.metadata?.videoEditOperation;
    return {
        capability: mode,
        input,
        videoOperation,
        videoSeconds: mode === "video" ? config.videoSeconds : undefined,
        options: modelRequestOptions(config, mode),
    };
}

export function buildGenerationConfig(config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasGenerationMode, requirements?: ModelRequirements): AiConfig {
<<<<<<< HEAD
    // Config / 图片 / 视频 / 音频节点都可读工作流元数据；文本仍只走渠道模型。
    const resolvedProvider = mode !== "text" ? resolveCanvasWorkflowProvider(node?.metadata) : "model";
    let workflowProvider: "model" | "runninghub" | "comfyui" = resolvedProvider === "runninghub" || resolvedProvider === "comfyui" ? resolvedProvider : "model";
=======
>>>>>>> upstream/main
    const defaultModel = mode === "image" ? config.imageModel : mode === "video" ? config.videoModel : mode === "audio" ? config.audioModel : config.textModel;
    const fallbackModel = mode === "image" ? defaultConfig.imageModel : mode === "video" ? defaultConfig.videoModel : mode === "audio" ? defaultConfig.audioModel : defaultConfig.textModel;
    const storedModel = resolveCanvasGenerationModel(config, node?.metadata?.model, mode);
    const preferredModel = storedModel || resolveCanvasGenerationModel(config, defaultModel, mode) || fallbackModel;
    // 节点未显式选渠道模型、且本机 ComfyUI 已启用并有对应工作流时，直接走本机生成，避免视频下拉空态只能跳设置。
    if (workflowProvider === "model" && (mode === "image" || mode === "video") && !node?.metadata?.model?.trim()) {
        const cloudModel = preferredModel.trim();
        const cloudChannel = cloudModel ? resolveModelChannel(config, cloudModel) : null;
        const cloudReady = Boolean(cloudChannel?.baseUrl?.trim() && cloudChannel && channelHasGenerationCredential(cloudChannel));
        const slot = resolveWorkflowUsageSlot({
            mode,
            generationType: node?.metadata?.generationType,
            videoEditOperation: node?.metadata?.videoEditOperation,
            referenceImageCount: requirements?.input?.imageCount,
            referenceVideoCount: requirements?.input?.videoCount,
        });
        const localWorkflow = config.comfyUI.enabled && config.comfyUI.baseUrl.trim()
            ? (node?.metadata?.comfyUIWorkflowId?.trim()
                ? config.comfyUI.workflows.find((item) => item.workflowId.trim() === node.metadata?.comfyUIWorkflowId?.trim())
                : pickComfyUIWorkflowForSlot(config.comfyUI, slot))
            : undefined;
        if (!cloudReady && localWorkflow?.workflowId?.trim() && localWorkflow.workflowJson && Object.keys(localWorkflow.workflowJson).length) {
            workflowProvider = "comfyui";
        }
    }
    // 先合并节点上的实时选择，再做兼容性匹配。否则路由只看到全局默认值，节点改过的时长、分辨率或布尔能力无法参与分流。
<<<<<<< HEAD
    const workflowParameters = node?.metadata?.workflowParameters || {};
    const slot = workflowProvider === "comfyui"
        ? resolveWorkflowUsageSlot({
            mode,
            generationType: node?.metadata?.generationType,
            videoEditOperation: node?.metadata?.videoEditOperation,
            referenceImageCount: requirements?.input?.imageCount,
            referenceVideoCount: requirements?.input?.videoCount,
        })
        : undefined;
    const runningHubWorkflowId = node?.metadata?.runningHubWorkflowId?.trim() || config.runningHub.workflowId.trim();
    const nodeComfyUIWorkflowId = node?.metadata?.comfyUIWorkflowId?.trim() || "";
    const nodeComfyUIWorkflow = nodeComfyUIWorkflowId
        ? config.comfyUI.workflows.find((item) => item.workflowId.trim() === nodeComfyUIWorkflowId)
        : undefined;
    const nodeComfyUISlot = nodeComfyUIWorkflow?.usageSlot;
    const slotDefaultId = slot ? String(config.comfyUI.defaultWorkflows?.[slot] || "").trim() : "";
    const shouldPreferSlotDefault = Boolean(
        slot
        && slotDefaultId
        && !Object.values(nodeComfyUIWorkflow?.workflowJson || {}).some((node) => (node as { class_type?: string })?.class_type === "MiniMaxH3ReferenceToVideo")
        && (!nodeComfyUIWorkflowId || (nodeComfyUISlot && nodeComfyUISlot !== slot)),
    );
    const pickedComfyUI = workflowProvider === "comfyui"
        ? (shouldPreferSlotDefault ? pickComfyUIWorkflowForSlot(config.comfyUI, slot) : undefined)
            || (nodeComfyUIWorkflowId ? nodeComfyUIWorkflow : undefined)
            || pickComfyUIWorkflowForSlot(config.comfyUI, slot)
        : undefined;
    const comfyUIWorkflowId = pickedComfyUI?.workflowId?.trim() || nodeComfyUIWorkflowId || config.comfyUI.workflowId.trim();
    const selectedRunningHubWorkflow = workflowProvider === "runninghub"
        ? config.runningHub.workflows.find((item) => item.workflowId.trim() === runningHubWorkflowId && (!node?.metadata?.runningHubWorkflowKind || (item.kind === "app" ? "app" : "workflow") === node.metadata.runningHubWorkflowKind))
        : undefined;
    const selectedComfyUIWorkflow = workflowProvider === "comfyui"
        ? config.comfyUI.workflows.find((item) => item.workflowId.trim() === comfyUIWorkflowId)
        : undefined;
    const selectedWorkflowFields = workflowProvider === "runninghub"
        ? selectedRunningHubWorkflow?.fields?.length ? selectedRunningHubWorkflow.fields : workflowVideoFieldsFromJson(selectedRunningHubWorkflow?.workflowJson)
        : workflowProvider === "comfyui"
          ? selectedComfyUIWorkflow?.fields?.length ? selectedComfyUIWorkflow.fields : workflowVideoFieldsFromJson(selectedComfyUIWorkflow?.workflowJson)
          : [];
    const workflowOutputSize = workflowProvider === "model" ? "" : workflowOutputSizeValue(selectedWorkflowFields, workflowParameters);
    const workflowParameterValue = (source: string) => {
        const value = workflowParameters[`source:${source}`];
        return value === undefined || value === null ? undefined : String(value);
    };
=======
>>>>>>> upstream/main
    const requestedConfig: AiConfig = {
        ...config,
        quality: node?.metadata?.quality ?? config.quality ?? defaultConfig.quality,
        size: node?.metadata?.size ?? config.size ?? defaultConfig.size,
        transparentBackground: node?.metadata?.transparentBackground ?? config.transparentBackground ?? defaultConfig.transparentBackground,
        seedreamMode: node?.metadata?.seedreamMode ?? config.seedreamMode,
        seedreamMaxImages: node?.metadata?.seedreamMaxImages ?? config.seedreamMaxImages,
        seedreamOutputFormat: node?.metadata?.seedreamOutputFormat ?? config.seedreamOutputFormat,
        seedreamOptimize: node?.metadata?.seedreamOptimize ?? config.seedreamOptimize,
        seedreamWatermark: node?.metadata?.seedreamWatermark ?? config.seedreamWatermark ?? defaultConfig.seedreamWatermark,
        mjRaw: node?.metadata?.mjRaw ?? config.mjRaw,
        mjQuality: node?.metadata?.mjQuality ?? config.mjQuality,
        mjStylize: node?.metadata?.mjStylize ?? config.mjStylize,
        mjChaos: node?.metadata?.mjChaos ?? config.mjChaos,
        mjNo: node?.metadata?.mjNo ?? config.mjNo,
        mjStyleCode: node?.metadata?.mjStyleCode ?? config.mjStyleCode,
        videoSeconds: !modelCapabilityConfigFor(config, preferredModel).video?.duration.continuous
            ? normalizeVideoDuration(node?.metadata?.seconds ?? config.videoSeconds ?? defaultConfig.videoSeconds)
            : String(node?.metadata?.seconds ?? config.videoSeconds ?? defaultConfig.videoSeconds),
        vquality: normalizeVideoResolution(node?.metadata?.vquality ?? config.vquality ?? defaultConfig.vquality),
        videoGenerateAudio: node?.metadata?.generateAudio ?? config.videoGenerateAudio ?? defaultConfig.videoGenerateAudio,
        videoWatermark: node?.metadata?.watermark ?? config.videoWatermark ?? defaultConfig.videoWatermark,
        videoDraft: node?.metadata?.draft ?? config.videoDraft ?? defaultConfig.videoDraft,
        videoReturnLastFrame: node?.metadata?.returnLastFrame ?? config.videoReturnLastFrame ?? defaultConfig.videoReturnLastFrame,
        videoArkPrivateAssetUpload: node?.metadata?.arkPrivateAssetUpload ?? config.videoArkPrivateAssetUpload ?? defaultConfig.videoArkPrivateAssetUpload,
        ...resolveAudioSpeechSettings(preferredModel, {
            audioVoice: node?.metadata?.audioVoice ?? config.audioVoice,
            audioFormat: node?.metadata?.audioFormat ?? config.audioFormat,
            audioSpeed: node?.metadata?.audioSpeed ?? config.audioSpeed,
            audioPitch: node?.metadata?.audioPitch ?? config.audioPitch,
            audioVolume: node?.metadata?.audioVolume ?? config.audioVolume,
            audioInstructions: node?.metadata?.audioInstructions ?? config.audioInstructions,
        }),
        count: String(node?.metadata?.count ?? (mode === "image" ? config.canvasImageCount || config.count || defaultConfig.count : config.count || defaultConfig.count)),
    };
    const imageSize = mode === "image" ? requestedConfig.size : undefined;
    // 无 requirements 的调用（重试、媒体工具等）也按当前能力与尺寸路由到组内最低价兼容模型，
    // 避免旧 metadata.model 不支持当前尺寸导致生成时被 normalize 回退。
    const liveOptions = modelRequestOptions(requestedConfig, mode);
    const baseRequirements = requirements?.capability ? { ...requirements, options: { ...liveOptions, ...(requirements.options || {}) } } : { capability: mode, options: liveOptions };
<<<<<<< HEAD
    if (mode === "video" && isH3Model(preferredModel) && requirements?.input) baseRequirements.videoOperation = h3VideoOperation(preferredModel, requirements.input, node?.metadata?.videoEditOperation);
    const model = workflowProvider === "model" ? resolveCompatibleModel(config, preferredModel, imageSize ? { ...baseRequirements, imageSize } : baseRequirements) || preferredModel : preferredModel;
    const generationDefaults: Partial<ModelGenerationDefaults> =
        workflowProvider === "model"
            ? resolveModelGenerationDefaults(
                  config,
                  model,
                  mode === "image" ? "image" : mode === "video" ? "video" : undefined,
                  mode === "image"
                      ? {
                            size: node?.metadata?.size,
                            quality: node?.metadata?.quality,
                            transparentBackground: node?.metadata?.transparentBackground,
                            count: requestedConfig.count,
                        }
                      : {
                            size: node?.metadata?.size,
                            videoSeconds: node?.metadata?.seconds,
                            vquality: node?.metadata?.vquality,
                            videoGenerateAudio: node?.metadata?.generateAudio,
                            videoWatermark: node?.metadata?.watermark,
                        },
                  {
                      size: requestedConfig.size,
                      quality: requestedConfig.quality,
                      transparentBackground: requestedConfig.transparentBackground,
                      count: requestedConfig.count,
                      videoSeconds: requestedConfig.videoSeconds,
                      vquality: requestedConfig.vquality,
                      videoGenerateAudio: requestedConfig.videoGenerateAudio,
                      videoWatermark: requestedConfig.videoWatermark,
                  },
              )
            : {};
    const modeCapability = mode === "video" || mode === "audio" ? mode : "image";
    const runningHubCapability = normalizeRunningHubCapability(selectedRunningHubWorkflow?.capability, normalizeRunningHubCapability(config.runningHub.capability));
    const runningHub = {
        ...config.runningHub,
        enabled: workflowProvider === "runninghub" && config.runningHub.enabled,
        selectedKind: selectedRunningHubWorkflow?.kind === "app" ? ("app" as const) : ("workflow" as const),
        workflowId: runningHubWorkflowId,
        capability: runningHubCapability,
        workflows:
            workflowProvider === "runninghub"
                ? config.runningHub.workflows.map((item) =>
                      item.workflowId.trim() === runningHubWorkflowId && (!node?.metadata?.runningHubWorkflowKind || (item.kind === "app" ? "app" : "workflow") === node.metadata.runningHubWorkflowKind)
                          ? { ...item, fields: applyWorkflowParameterValues(item.fields?.length ? item.fields : (workflowVideoFieldsFromJson(item.workflowJson) as WorkflowFieldMapping[]), workflowParameters) }
                          : item,
                  )
                : config.runningHub.workflows,
    };
    const comfyUICapability = normalizeRunningHubCapability(selectedComfyUIWorkflow?.capability, normalizeRunningHubCapability(config.comfyUI.capability));
    const comfyUI = {
        ...config.comfyUI,
        enabled: workflowProvider === "comfyui" && config.comfyUI.enabled,
        workflowId: comfyUIWorkflowId,
        capability: comfyUICapability,
        workflows: workflowProvider === "comfyui"
            ? config.comfyUI.workflows.map((item) => item.workflowId.trim() === comfyUIWorkflowId
                ? { ...item, fields: applyWorkflowParameterValues(item.fields?.length ? item.fields : workflowVideoFieldsFromJson(item.workflowJson) as WorkflowFieldMapping[], workflowParameters) }
                : item)
            : config.comfyUI.workflows,
    };
    const resolvedVquality = generationDefaults.vquality ?? requestedConfig.vquality;
    return {
        ...requestedConfig,
        taskWorkflowProvider: workflowProvider,
        runningHub,
        comfyUI,
=======
    const model = resolveCompatibleModel(config, preferredModel, imageSize ? { ...baseRequirements, imageSize } : baseRequirements) || preferredModel;
    const generationDefaults: Partial<ModelGenerationDefaults> = resolveModelGenerationDefaults(
        config,
        model,
        mode === "image" ? "image" : mode === "video" ? "video" : undefined,
        mode === "image"
            ? {
                  size: node?.metadata?.size,
                  quality: node?.metadata?.quality,
                  transparentBackground: node?.metadata?.transparentBackground,
                  count: requestedConfig.count,
              }
            : {
                  size: node?.metadata?.size,
                  videoSeconds: node?.metadata?.seconds,
                  vquality: node?.metadata?.vquality,
                  videoGenerateAudio: node?.metadata?.generateAudio,
                  videoWatermark: node?.metadata?.watermark,
              },
        {
            size: requestedConfig.size,
            quality: requestedConfig.quality,
            transparentBackground: requestedConfig.transparentBackground,
            count: requestedConfig.count,
            videoSeconds: requestedConfig.videoSeconds,
            vquality: requestedConfig.vquality,
            videoGenerateAudio: requestedConfig.videoGenerateAudio,
            videoWatermark: requestedConfig.videoWatermark,
        },
    );
    const resolvedVquality = generationDefaults.vquality ?? requestedConfig.vquality;
    return {
        ...requestedConfig,
>>>>>>> upstream/main
        model,
        quality: generationDefaults.quality || requestedConfig.quality,
        size: generationDefaults.size ?? requestedConfig.size,
        transparentBackground: generationDefaults.transparentBackground || (requestedConfig.transparentBackground === "true" ? "true" : "false"),
        videoSeconds: generationDefaults.videoSeconds || requestedConfig.videoSeconds,
        vquality: resolvedVquality,
        videoGenerateAudio: generationDefaults.videoGenerateAudio || requestedConfig.videoGenerateAudio,
        videoWatermark: generationDefaults.videoWatermark || requestedConfig.videoWatermark,
        videoDraft: requestedConfig.videoDraft === "true" && (!resolvedVquality || /^480p?$/i.test(String(resolvedVquality))) ? "true" : "false",
        videoReturnLastFrame: requestedConfig.videoReturnLastFrame,
        videoArkPrivateAssetUpload: requestedConfig.videoArkPrivateAssetUpload,
        count: generationDefaults.count || requestedConfig.count,
    };
}

export function resolveCanvasGenerationModel(config: AiConfig, model: string | undefined, mode: CanvasGenerationMode): string {
    if (!model) return "";
    const normalized = normalizeModelOptionValue(model, config.channels);
    if (!normalized) return "";
    return configuredModelMatchesCapability(config, normalized, mode) ? normalized : "";
}

export function preferredMediaGeneratorMetadata(
    config: AiConfig,
    mode: "image" | "video" | "audio",
    overrides: CanvasNodeMetadata = {},
): CanvasNodeMetadata {
    const prefs = useCreationPreferencesStore.getState().preferences;
    if (mode === "image" && prefs.image) {
        const preferredModel =
            overrides.model
            || resolveCanvasGenerationModel(config, prefs.image.model, "image")
            || resolveCanvasGenerationModel(config, config.imageModel, "image")
            || config.imageModel
            || defaultConfig.imageModel;
        const requested = {
            size: overrides.size ?? prefs.image.ratio,
            quality: overrides.quality ?? prefs.image.quality,
            count: overrides.count === undefined ? prefs.image.count : String(overrides.count),
            transparentBackground: overrides.transparentBackground ?? prefs.image.transparentBackground,
        };
        const model = resolveCompatibleModel(config, preferredModel, {
            capability: "image",
            imageSize: requested.size,
            options: requested,
        }) || preferredModel;
        const normalized = resolveModelGenerationDefaults(config, model, "image", requested);
        return mediaGeneratorMetadata({
            generationMode: "image",
            ...((prefs.image.model || model !== preferredModel) && model ? { model } : {}),
            ...(prefs.image.ratio && normalized.size ? { size: normalized.size } : {}),
            ...(prefs.image.quality && normalized.quality ? { quality: normalized.quality } : {}),
            ...(prefs.image.count && normalized.count ? { count: Number(normalized.count) || 1 } : {}),
            ...(prefs.image.transparentBackground && normalized.transparentBackground ? { transparentBackground: normalized.transparentBackground } : {}),
            ...overrides,
        });
    }
    if (mode === "video" && prefs.video) {
        const preferredModel =
            overrides.model
            || resolveCanvasGenerationModel(config, prefs.video.model, "video")
            || resolveCanvasGenerationModel(config, config.videoModel, "video")
            || config.videoModel
            || defaultConfig.videoModel;
        const saved = savedVideoSettings(prefs, preferredModel, config.videoModel);
        const requested = {
            size: overrides.size ?? saved?.ratio,
            videoSeconds: overrides.seconds ?? saved?.seconds,
            vquality: overrides.vquality ?? saved?.videoQuality,
            videoGenerateAudio: overrides.generateAudio ?? saved?.generateAudio,
            videoWatermark: overrides.watermark ?? saved?.watermark,
        };
        const model = resolveCompatibleModel(config, preferredModel, {
            capability: "video",
            videoSeconds: requested.videoSeconds,
            options: requested,
        }) || preferredModel;
        const normalized = resolveModelGenerationDefaults(config, model, "video", requested);
        const booleans = resolveModelVideoBooleanOptions(config, model, requested);
        return mediaGeneratorMetadata({
            generationMode: "video",
            ...((prefs.video.model || model !== preferredModel) && model ? { model } : {}),
            ...(saved?.ratio && normalized.size ? { size: normalized.size } : {}),
            ...(saved?.seconds && normalized.videoSeconds ? { seconds: normalized.videoSeconds } : {}),
            ...(saved?.videoQuality && normalized.vquality ? { vquality: normalized.vquality } : {}),
            ...(saved?.generateAudio !== undefined ? { generateAudio: booleans.videoGenerateAudio } : {}),
            ...(saved?.watermark !== undefined ? { watermark: booleans.videoWatermark } : {}),
            ...(saved?.draft !== undefined ? { draft: saved.draft } : {}),
            ...(saved?.returnLastFrame !== undefined ? { returnLastFrame: saved.returnLastFrame } : {}),
            ...(saved?.arkPrivateAssetUpload !== undefined ? { arkPrivateAssetUpload: saved.arkPrivateAssetUpload } : {}),
            ...(saved?.h3Options ? { videoH3Options: saved.h3Options } : {}),
            ...overrides,
        });
    }
    return mediaGeneratorMetadata({ generationMode: mode, ...overrides });
}

<<<<<<< HEAD
function applyWorkflowParameterValues(fields: WorkflowFieldMapping[] | undefined, values: Record<string, unknown>) {
    if (!fields?.length || !Object.keys(values).length) return fields;
    return fields.map((field) => {
        const key = workflowFieldKey(field);
        const randomKey = workflowFieldRandomKey(field);
        const hasValue = workflowFieldHasStoredValue(field, values);
        const hasRandom = Object.prototype.hasOwnProperty.call(values, randomKey);
        if (!hasValue && !hasRandom) return field;
        const value = workflowFieldSubmissionValue(field, workflowFieldCurrentValue(field, values));
        // 画布动态参数按具体字段覆盖，不能继续走 aspectRatio/quality 等全局来源，
        // 否则同一工作流中的两个同类参数会被折叠成同一个值。
        return {
            ...field,
            ...(hasValue ? { fieldValue: value, value } : {}),
            source: "",
            sourceAutomatic: false,
            sourceFromUpstream: false,
            randomEnabled: hasRandom ? values[randomKey] === true : hasValue ? false : field.randomEnabled,
        };
    });
=======


// Replace model-specific fields together so an unsubmitted draft cannot leak into another model.
export function videoModelSelectionPatch(config: AiConfig, model: string): Partial<CanvasNodeMetadata> {
    const settings = preferredMediaGeneratorMetadata(config, "video", { model });
    return {
        model, size: settings.size, seconds: settings.seconds, vquality: settings.vquality,
        generateAudio: settings.generateAudio, watermark: settings.watermark,
        draft: settings.draft, returnLastFrame: settings.returnLastFrame,
        videoH3Options: settings.videoH3Options, arkPrivateAssetUpload: settings.arkPrivateAssetUpload,
    };
>>>>>>> upstream/main
}
