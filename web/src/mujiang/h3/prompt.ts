import presets from "../../../../plugins/mujiang-comfyui/presets.json";
import { nodeDuration } from "@/mujiang/comfyui/video-options";

type PromptFields = { integrated_multimodal_description: string; overall_soundscape: string; non_diegetic_music: string };
export type H3Reference = { kind: "Subject" | "Picture" | "Video" | "Audio"; description: string };
type Mode = "T2VA" | "I2VA" | "FL2VA" | "L2VA" | "Ref2VA";

export function h3Duration(seconds: number, metadata?: Parameters<typeof nodeDuration>[0]) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new RangeError("镜头时长必须大于零");
  const tier = nodeDuration(metadata, String(seconds), presets);
  if (!tier) throw new Error("插件缺少 H3 时长档位");
  return tier;
}

export function serializeH3Prompt(mode: Mode, fields: PromptFields, tier: ReturnType<typeof h3Duration>, references: readonly H3Reference[], summary: string) {
  const seconds = tier.seconds;
  let lead = "";
  if (mode === "FL2VA") {
    lead = `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  } else if (mode === "L2VA") {
    lead = `How the reference pictures align with the target video — <Picture 1> (from [Shot 1]) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  } else if (mode === "I2VA") {
    lead = "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.";
  }
  let sections: Record<string, string> = fields;
  if (mode === "Ref2VA") {
    if (!references.length) throw new Error("参考模式缺少素材");
    const counts = new Map();
    const definitions = [];
    const retention = [];
    for (const { kind, description } of references) {
      if (!description.trim()) throw new Error("参考素材缺少描述");
      const index = (counts.get(kind) || 0) + 1;
      counts.set(kind, index);
      const tag = `<${kind} ${index}>`;
      definitions.push(`${tag} ${description.trim()}`);
      retention.push(`${tag} ${kind === "Audio" ? "reference" : "fully_preserved"}`);
    }
    sections = {
      subject_definitions: definitions.join("\n"),
      summary,
      retention_analysis: retention.join("\n"),
      detailed_description: fields.integrated_multimodal_description,
      overall_soundscape: fields.overall_soundscape,
      non_diegetic_music: fields.non_diegetic_music,
    };
  }
  return [lead, ...Object.entries(sections).map(([name, value]) => `${name}:\n${value}`)].filter(Boolean).join("\n\n");
}
