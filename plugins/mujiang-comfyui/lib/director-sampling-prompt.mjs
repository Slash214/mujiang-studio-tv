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

export function samplingTimecodes(prompt, contextFrames, fps) {
  if (!contextFrames) return prompt;
  // The sampler sees the pinned prefix. Export removes it from the clock.
  const prefixMs = Math.round(contextFrames * 1000 / fps);
  const parts = prompt.split(/(<d>[\s\S]*?<\/d>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/((?:^[ \t]*|\[Shot[ \t]+\d+\][ \t]*|[.!?][ \t]+)At[ \t]+)(\d{2}):([0-5]\d)\.(\d{3})(?!\d)/gim, (_, at, m, s, ms) => {
      const total = (Number(m)*60 + Number(s))*1000 + Number(ms) + prefixMs;
      const minutes = String(Math.floor(total / 60000)).padStart(2, "0");
      const seconds = String(Math.floor(total / 1000) % 60).padStart(2, "0");
      return at + minutes + ":" + seconds + "." + String(total % 1000).padStart(3, "0");
    });
  }
  return parts.join("");
}
