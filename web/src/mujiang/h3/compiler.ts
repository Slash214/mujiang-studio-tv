import { MVP_VIDEO_WORKFLOWS, resolveVideoUsage, type VideoSlotSignals } from "@/mujiang/comfyui/contract";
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

type Media = Pick<VideoSlotSignals, "i2vSupportsSubjects" | "r2vSupports"> & {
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
    const hasStartFrame = Boolean(startId && media.nodes?.some(node => node.id === startId && node.type === "image" && node.metadata?.content?.trim()));
    if (wantsEnd && !hasStartFrame) throw new Error("FL2V 未接入，降级 IV2 需要补首帧。");
    const { slot, mode_reason, ignoreSubjects } = resolveVideoUsage({
        references: media.references, hasStartFrame, i2vSupportsSubjects: media.i2vSupportsSubjects, r2vSupports: media.r2vSupports,
    });
    if (slot === "video_t2v" && media.hasMainCharacter) throw new Error("主角镜需要首帧或参考素材。");
    if (slot !== "video_t2v" && slot !== "video_i2v" && slot !== "video_r2v") throw new Error("H3 未接入工作流 " + slot);
    const mode = ({ video_t2v: "T2VA", video_i2v: "I2VA", video_r2v: "Ref2VA" } as const)[slot];
    const references = (media.references ?? []).filter(ref => !(ignoreSubjects && ref.kind === "Subject"));
    if (references.some(ref => !ref.description.trim())) throw new Error("参考素材缺少描述");
    return { mode, requested: wantsEnd ? "FL2VA" : mode, workflow_id: workflow[slot], references,
        reason: wantsEnd ? "FL2V 未接入，降级 I2V，终点姿态需质检。" + mode_reason : mode_reason } as const;
}

type Speech = { speaker: string; text: string; voiceover?: boolean; language?: string };
type Row = Pick<StoryboardRow, "shotSize" | "camera" | "plotDescription" | "audioEffects" | "continuityOut" | "durationSeconds" | "dialogue" | "imageNodeId"> & Partial<Pick<StoryboardRow, "videoMotionPrompt" | "lightingAndAtmosphere" | "performanceBlocking" | "characters">>;
type Options = Media & { continuityIn?: string; heroShot?: boolean; speech?: readonly Speech[]; music?: string };

export function compileH3Shot(row: Row, options: Options) {
    const selection = selectH3Mode(options);
    const tier = h3Duration(row.durationSeconds, options.videoMetadata);
    const story = { continuity_in: options.continuityIn?.trim() || "", continuity_out: row.continuityOut.trim() };
    const visualFields = { shotSize: row.shotSize, camera: row.camera, lightingAndAtmosphere: row.lightingAndAtmosphere,
        continuity_in: story.continuity_in, plotDescription: row.plotDescription, performanceBlocking: row.performanceBlocking,
        videoMotionPrompt: row.videoMotionPrompt, continuity_out: story.continuity_out };
    const warnings: string[] = [];
    const checkVisual = (field: string, value?: string) => {
        const description = value?.replace(/不(?:远|断|同|久|由|禁|住|少|过)|别墅|[分特区识鉴告个性类级差景]别/g, " ");
        const negative = description?.match(/不要|没[有躲动走跑看说抬低转眨笑哭开闭拿伸举放停退进碰出现]|禁止|避免|不|勿|别|\b(?:no|not|without|don['’]t|avoid)\b/i);
        if (negative) warnings.push(`${field} 含“${negative[0]}”，建议改成正向描述，写清希望画面中出现的内容。`);
    };
    for (const [field, value] of Object.entries(visualFields)) checkVisual(field, value);
    const speakers = new Map<string, string>();
    const speech = (options.speech ?? []).map(line => {
        const speaker = line.speaker.trim();
        const language = line.language?.trim() || "Chinese";
        if (!speaker || !line.text.trim() || /[<>]/.test(line.text + speaker) || /[<>\[\]\r\n]/.test(language)) throw new Error("对白需要说话人、语言和逐字台词");
        if (!speakers.has(speaker)) {
            const description = row.characters?.find(card => card.characterName.trim() === speaker)?.characterDescription;
            const firstSentence = description?.trim().split(/[。！？.!?\r\n]/, 1)[0] ?? "";
            const appearance = Array.from(firstSentence).slice(0, 20).join("").trim();
            if (appearance) checkVisual(`${speaker}角色卡`, appearance);
            else warnings.push(`说话人“${speaker}”缺少角色卡外观描述，已使用名字标注。`);
            const name = appearance ? `${appearance} ${speaker}` : speaker;
            speakers.set(speaker, `${name} (S${speakers.size + 1})`);
        }
        const quoted = `<d>[${language}] ${line.text}</d>`;
        const action = line.voiceover ? `says in an off-screen voiceover: ${quoted} All on-screen characters keep their lips completely closed during the voiceover.` : `says, ${quoted}`;
        return `${speakers.get(speaker)} ${action}`;
    });
    if (row.dialogue.trim() && !speech.length) throw new Error("请为分镜台词绑定说话人及画外音属性");
    const summary = row.plotDescription.trim() || row.videoMotionPrompt?.trim();
    if (!summary) throw new Error("缺少分镜画面描述");
    const visual = [...Object.values(visualFields), ...speech].filter(Boolean);
    const sound = row.audioEffects.split(/[；;]/).map(part => part.trim()).filter(Boolean);
    if (sound.includes("无开口") && !speech.length) visual.push("画内角色保持闭嘴。");
    const fields = {
        integrated_multimodal_description: `[Shot 1] 在 ${tier.seconds.toFixed(2)} 秒内依次完成镜内动作。 ${visual.join(" ")}`,
        overall_soundscape: sound.filter(part => part !== "无开口").join("；") || "N/A",
        non_diegetic_music: options.music?.trim() || "N/A",
    };
    const prompt = serializeH3Prompt(selection.mode, fields, tier, selection.references, summary);
    return { duration_sec: tier.seconds, fields, prompt, story, warnings, references: selection.references, generation: { mode: selection.mode, requested_mode: selection.requested, workflow_id: selection.workflow_id, mode_reason: selection.reason }, qc: h3QualityPolicy(options.heroShot) };
}
