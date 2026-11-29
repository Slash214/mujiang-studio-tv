import { MVP_VIDEO_WORKFLOWS, resolveVideoUsageSlot } from "@/mujiang/comfyui/contract";
import type { CanvasNodeData, StoryboardRow } from "@/types/canvas";
import { h3Duration, serializeH3Prompt, type H3Reference } from "./prompt";

/** Counts include the first generation, as in Shot JSON qc.max_attempts. */
export function h3QualityPolicy(heroShot = false) {
    return {
        max_attempts: heroShot ? 5 : 3, identity_min: 2, handoff_min: 2, total_min: 10,
        fallback: heroShot ? ["strengthen_anchors", "split_shot", "simplify_motion"] as const : ["strengthen_anchors", "split_shot"] as const,
    };
}

export function nextH3Retry(failedAttempts: number, heroShot = false) {
    if (!Number.isSafeInteger(failedAttempts) || failedAttempts < 1) throw new RangeError("需要已失败的尝试次数");
    const policy = h3QualityPolicy(heroShot);
    if (failedAttempts >= policy.max_attempts) return null;
    return policy.fallback[Math.min(failedAttempts, policy.fallback.length) - 1];
}

type Media = {
    hasMainCharacter: boolean;
    videoMetadata?: Parameters<typeof h3Duration>[1];
    nodes?: readonly Pick<CanvasNodeData, "id" | "type" | "metadata">[];
    lastFrame?: string;
    preciseEnding?: boolean;
    references?: readonly H3Reference[];
};

const workflow = Object.fromEntries(MVP_VIDEO_WORKFLOWS.map(item => [item.usageSlot, item.workflowId]));

export function selectH3Mode(media: Media) {
    const wantsEnd = Boolean(media.lastFrame?.trim() || media.preciseEnding);
    const startId = media.videoMetadata?.videoStartFrameNodeId;
    if (startId && media.nodes?.some(node => node.id === startId && node.type === "image" && node.metadata?.content?.trim())) {
        return { mode: "I2VA", requested: wantsEnd ? "FL2VA" : "I2VA", workflow_id: workflow.video_i2v,
            reason: wantsEnd ? "FL2V 未接入，降级 I2V，以首帧锚定；终点姿态需质检。" : "首帧锚定，使用 IV2。" } as const;
    }
    if (wantsEnd) throw new Error("FL2V 未接入，降级 IV2 需要补首帧。");
    const images = media.references?.filter(ref => ref.kind === "Subject" || ref.kind === "Picture") ?? [];
    if (images.some(ref => !ref.description.trim())) throw new Error("参考素材缺少描述");
    const slot = resolveVideoUsageSlot({ referenceImageCount: images.length });
    if (slot === "video_i2v") return { mode: "I2VA", requested: "I2VA", workflow_id: workflow[slot], reason: "单张参考图使用 IV2。" } as const;
    if (slot === "video_r2v") return { mode: "Ref2VA", requested: "Ref2VA", workflow_id: workflow[slot], reason: "按绑定素材保持参考一致性。" } as const;
    if (media.hasMainCharacter) throw new Error("主角镜需要首帧或参考素材。");
    return { mode: "T2VA", requested: "T2VA", workflow_id: workflow.video_t2v, reason: "无角色锚定需求的空镜。" } as const;
}

type Speech = { speaker: string; text: string; voiceover?: boolean; language?: string };
type Row = Pick<StoryboardRow, "shotSize" | "camera" | "plotDescription" | "audioEffects" | "continuityOut" | "durationSeconds" | "dialogue" | "imageNodeId"> & Partial<Pick<StoryboardRow, "videoMotionPrompt" | "lightingAndAtmosphere" | "performanceBlocking">>;
type Options = Media & { continuityIn?: string; heroShot?: boolean; speech?: readonly Speech[]; music?: string };

export function compileH3Shot(row: Row, options: Options) {
    const selection = selectH3Mode(options);
    const tier = h3Duration(row.durationSeconds, options.videoMetadata);
    const speakers = new Map<string, number>();
    const speech = (options.speech ?? []).map(line => {
        const speaker = line.speaker.trim();
        const language = line.language?.trim() || "Chinese";
        if (!speaker || !line.text.trim() || /[<>]/.test(line.text + speaker) || /[<>\[\]\r\n]/.test(language)) throw new Error("对白需要说话人、语言和逐字台词");
        if (!speakers.has(speaker)) speakers.set(speaker, speakers.size + 1);
        const quoted = `<d>[${language}] ${line.text}</d>`;
        const action = line.voiceover ? `says in an off-screen voiceover: ${quoted} All on-screen characters keep their lips completely closed during the voiceover.` : `says, ${quoted}`;
        return `${speaker} (S${speakers.get(speaker)}) ${action}`;
    });
    if (row.dialogue.trim() && !speech.length) throw new Error("请为分镜台词绑定说话人及画外音属性");
    const summary = row.plotDescription.trim() || row.videoMotionPrompt?.trim();
    if (!summary) throw new Error("缺少分镜画面描述");
    const story = { continuity_in: options.continuityIn?.trim() || "", continuity_out: row.continuityOut.trim() };
    const visual = [row.shotSize, row.camera, row.lightingAndAtmosphere, story.continuity_in, row.plotDescription, row.performanceBlocking, row.videoMotionPrompt, story.continuity_out, ...speech].filter(Boolean);
    const sound = row.audioEffects.split(/[；;]/).map(part => part.trim()).filter(Boolean);
    if (sound.includes("无开口") && !speech.length) visual.push("画内角色保持闭嘴。");
    const fields = {
        integrated_multimodal_description: `[Shot 1] 在 ${tier.seconds.toFixed(2)} 秒内依次完成镜内动作。 ${visual.join(" ")}`,
        overall_soundscape: sound.filter(part => part !== "无开口").join("；") || "N/A",
        non_diegetic_music: options.music?.trim() || "N/A",
    };
    const prompt = serializeH3Prompt(selection.mode, fields, tier, options.references ?? [], summary);
    return { duration_sec: tier.seconds, fields, prompt, story, generation: { mode: selection.mode, requested_mode: selection.requested, workflow_id: selection.workflow_id, mode_reason: selection.reason }, qc: h3QualityPolicy(options.heroShot) };
}
