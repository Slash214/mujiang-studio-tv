// One storyboard row describes one continuous shot. A cut starts a new row.
const alignment = {
  T2VA: "Generate the target video from the text description without reference media.",
  I2VA: "For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.",
  Ref2VA: "Align the target video with the reference media according to the subject definitions and retention analysis.",
};

/**
 * @typedef {{ integrated_multimodal_description: string, overall_soundscape: string, non_diegetic_music: string }} PromptFields
 * @typedef {{ kind: "Subject"|"Picture"|"Video"|"Audio", description: string }} H3Reference
 * @param {"T2VA"|"I2VA"|"FL2VA"|"L2VA"|"Ref2VA"} mode
 * @param {PromptFields} fields
 * @param {number} seconds
 * @param {readonly H3Reference[]} references
 * @param {string} summary
 */
export function serializeH3Prompt(mode, fields, seconds, references, summary) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new RangeError("镜头时长必须大于零");
  let lead = alignment[mode];
  if (mode === "FL2VA") {
    lead = `How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  } else if (mode === "L2VA") {
    lead = `How the reference pictures align with the target video — <Picture 1> (from [Shot 1]) aligns with the ${seconds.toFixed(2)}-second mark of the target video.`;
  }
  if (!lead) throw new RangeError("未知 H3 模式");
  let sections = fields;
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
  return [lead, ...Object.entries(sections).map(([name, value]) => `${name}:\n${value}`)].join("\n\n");
}
