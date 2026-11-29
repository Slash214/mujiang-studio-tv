import type { JSX } from "react";
import { Select } from "antd";

import { useConfigStore } from "@/stores/use-config-store";

import {
    defaultWorkflowIdForSlot,
    isMvpVideoUsageSlot,
    pluginModelId,
    pluginModelLabel,
    usageSlotLabel,
    workflowIdFromPluginModel,
    type ComfyUISettings,
} from "./contract";
import { H3_DURATION_SECONDS, H3_OUTPUT_SIZES, ceilH3Duration, h3ResolutionLabel } from "./video-options";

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
}): JSX.Element {
    const { settings, onSelectWorkflow } = props;
    const config = useConfigStore((state) => state.config);
    const workflows = settings.workflows.filter(isVideoWorkflow);
    const fromVideoModel = workflowIdFromPluginModel(config.videoModel);
    const preferred = defaultWorkflowIdForSlot(settings, "video_i2v");
    const selectedWorkflowId = workflows.some((workflow) => workflow.workflowId === fromVideoModel)
        ? fromVideoModel
        : workflows.some((workflow) => workflow.workflowId === preferred)
            ? preferred
            : workflows[0]?.workflowId;
    const durationValue = H3_DURATION_SECONDS.includes(config.videoSeconds) ? config.videoSeconds : ceilH3Duration(Number(config.videoSeconds) || 6);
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
                    onChange={(workflowId) => {
                        onSelectWorkflow(workflowId);
                        useConfigStore.getState().updateConfig("videoModel", pluginModelId(workflowId));
                    }}
                />
            </label>
            <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">时长</span>
                <Select
                    aria-label="时长"
                    className="w-full"
                    value={durationValue}
                    options={H3_DURATION_SECONDS.map((seconds) => ({ value: seconds, label: `${seconds} 秒` }))}
                    onChange={(value) => useConfigStore.getState().updateConfig("videoSeconds", value)}
                />
            </label>
            <label className="block space-y-1">
                <span className="mb-1 block text-xs font-medium text-foreground/55">分辨率</span>
                <Select
                    aria-label="分辨率"
                    className="w-full"
                    value={resolutionValue}
                    options={H3_OUTPUT_SIZES.map((resolution) => ({ value: resolution.id, label: h3ResolutionLabel(resolution.id) }))}
                    onChange={(value) => {
                        useConfigStore.getState().updateConfig("vquality", value);
                    }}
                />
            </label>
            <p className="text-xs leading-5 text-foreground/55">时长按插件 presets.json 向上归入合法档（5.17–15.08 秒）。分辨率是成片标准尺寸，横屏 1280×720 / 1920×1080。</p>
        </section>
    );
}
