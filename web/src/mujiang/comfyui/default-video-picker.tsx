import type { JSX } from "react";
import { Select } from "antd";

import { useConfigStore } from "@/stores/use-config-store";

import {
    isMvpVideoUsageSlot,
    H3_ALLROUND_WORKFLOW_ID, DEFAULT_H3_QUALITY_MODE, H3_QUALITY_MODES, type H3QualityMode,
    pluginModelLabel,
    usageSlotLabel,
    workflowIdFromPluginModel,
    type ComfyUISettings,
} from "./contract";
import { durationForSeconds, useVideoPresets } from "./video-options";

type VideoWorkflow = ComfyUISettings["workflows"][number];

function isVideoWorkflow(workflow: VideoWorkflow) {
    return isMvpVideoUsageSlot(workflow.usageSlot);
}

function isIv2Workflow(workflow: VideoWorkflow) {
    const title = workflow.title?.trim() || "";
    const id = workflow.workflowId.trim();
    return /^iv2$/i.test(id) || /^iv2$/i.test(title) || /图生视频/.test(id) || /图生视频/.test(title);
}

function videoWorkflowLabel(workflow: VideoWorkflow) {
    if (isIv2Workflow(workflow)) return "ComfyUI · IV2";
    return pluginModelLabel(workflow);
}

export function ComfyUIVideoDefaults(props: {
    settings: ComfyUISettings;
    onSelectWorkflow: (workflowId: string) => void;
    onQualityMode: (mode: H3QualityMode) => void;
}): JSX.Element {
    const { settings, onSelectWorkflow } = props;
    const config = useConfigStore((state) => state.config);
    const workflows = settings.workflows.filter(isVideoWorkflow);
    const fromVideoModel = workflowIdFromPluginModel(config.videoModel);
    const selectedWorkflowId = workflows.find((workflow) => workflow.workflowId === fromVideoModel)?.workflowId;
    const { data: presets, error } = useVideoPresets();
    const durationValue = presets && durationForSeconds(presets, config.videoSeconds);
    const resolutionValue = /1080/i.test(config.vquality || "") ? "1080p" : "720p";

    return (
        <section className="settings-section space-y-3">
            <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">默认视频模型</span>
                <Select
                    aria-label="默认视频模型"
                    className="w-full"
                    value={selectedWorkflowId || undefined}
                    placeholder={workflows.length ? "选择视频工作流" : "还没有视频工作流"}
                    disabled={!workflows.length}
                    options={workflows.map((workflow) => ({
                        value: workflow.workflowId,
                        label: videoWorkflowLabel(workflow),
                        slot: usageSlotLabel(workflow.usageSlot),
                    }))}
                    optionRender={(option) => (
                        <span className="flex min-w-0 items-center justify-between gap-3">
                            <span className="min-w-0 truncate">{option.data.label}</span>
                            {option.data.slot ? <span className="shrink-0 text-xs text-foreground/55">{option.data.slot}</span> : null}
                        </span>
                    )}
                    onChange={onSelectWorkflow}
                />
            </label>
            <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">时长</span>
                <Select
                    aria-label="时长"
                    className="w-full"
                    value={durationValue && String(durationValue.seconds)}
                    disabled={!presets}
                    options={presets?.durations.map(({ seconds }) => ({ value: String(seconds), label: `${seconds.toFixed(2)} 秒` }))}
                    onChange={(value) => useConfigStore.getState().updateConfig("videoSeconds", value)}
                />
            </label>
            {selectedWorkflowId === H3_ALLROUND_WORKFLOW_ID ? <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">生成档位（720p 交付）</span>
                <Select aria-label="生成档位" className="w-full" options={[...H3_QUALITY_MODES]}
                    value={workflows.find(item => item.workflowId === selectedWorkflowId)?.qualityMode ?? DEFAULT_H3_QUALITY_MODE}
                    onChange={props.onQualityMode} />
            </label> : <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">分辨率</span>
                <Select
                    aria-label="分辨率"
                    className="w-full"
                    value={resolutionValue}
                    options={presets?.resolutions.map((resolution) => ({ value: resolution.id, label: `${resolution.width}×${resolution.height}` }))}
                    onChange={(value) => {
                        useConfigStore.getState().updateConfig("vquality", value);
                    }}
                />
            </label>}
            {error && <p role="alert">{error.message}</p>}
        </section>
    );
}
