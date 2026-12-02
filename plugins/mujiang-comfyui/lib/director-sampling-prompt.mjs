const noWriting = "No subtitles, captions, signs or any legible writing appear anywhere at any time; any paper stays blank or turned away from the camera.";
const spokenOnly = "(spoken aloud only, never displayed as on-screen text)";

export function guardDirectorText(prompt) {
  // Keep the actual words inside dialogue tags byte-for-byte, including timecodes.
  const parts = prompt.split(/(<d>[\s\S]*?<\/d>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].split("\n").filter(line => line.trim() !== noWriting).join("\n");
    if (i && !parts[i].trimStart().startsWith(spokenOnly)) parts[i] = " " + spokenOnly + parts[i];
  }
  const body = parts.join("").trim();
  const first = /(^detailed_description:[^\n]*)/im;
  const guarded = first.test(body) ? body.replace(first, "$1\n" + noWriting) : noWriting + "\n" + body;
  return guarded + "\n" + noWriting;
}

// Only native Director's designed hard cuts receive the measured model lead.
// The optional fourth argument leaves H3C on its own uncalibrated sampler clock.
export function samplingTimecodes(prompt, contextFrames, fps, director) {
  if (!contextFrames) return prompt;
  // The sampler sees the pinned prefix. Export removes it from the clock.
  const prefixMs = Math.round(contextFrames * 1000 / fps);
  const leadFrames = director?.cutLeadFrames ?? 12;
  if (director && (!Number.isSafeInteger(leadFrames) || leadFrames < 0)) throw new Error("Director 硬切校准帧数必须是非负整数，设为 0 可关闭");
  const parts = prompt.split(/(<d>[\s\S]*?<\/d>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/((?:^[ \t]*|\[Shot[ \t]+\d+\][ \t]*|[.!?][ \t]+)At[ \t]+)(\d{2}):([0-5]\d)\.(\d{3})(?!\d)([ \t]*,[ \t]*the camera cuts\b)?/gim, (match, at, m, s, ms, cut = "") => {
      const displayMs = (Number(m)*60 + Number(s))*1000 + Number(ms);
      const shot = at.match(/\[Shot[ \t]+(\d+)\]/i);
      if (director && Number(shot?.[1]) === 1 && displayMs === 0) return match;
      let targetMs = displayMs;
      if (director && cut && Number(shot?.[1]) > 1 && displayMs > 0 && leadFrames > 0) {
        const lastMs = (director.visibleFrames - 1) * 1000 / fps;
        // Taper at the tail so late adjacent cuts retain their order.
        const headroom = Math.max(0, lastMs - displayMs);
        targetMs = Math.min(lastMs, displayMs + Math.min(leadFrames * 1000 / fps, headroom / 2));
      }
      const total = Math.round(targetMs) + prefixMs;
      const minutes = String(Math.floor(total / 60000)).padStart(2, "0");
      const seconds = String(Math.floor(total / 1000) % 60).padStart(2, "0");
      return at + minutes + ":" + seconds + "." + String(total % 1000).padStart(3, "0") + cut;
    });
  }
  return parts.join("");
}
