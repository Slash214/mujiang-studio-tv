import { spawn } from "node:child_process";

const maxImageBytes = 64 * 1024 * 1024;

async function imageBytes(ref, signal) {
  if (ref.dataUrl) {
    const match = /^data:image\/[\w.+-]+;base64,([\s\S]+)$/i.exec(ref.dataUrl);
    if (!match || match[1].length > maxImageBytes * 4 / 3 + 4) throw new Error("角色卡图片格式或大小无效");
    return Buffer.from(match[1], "base64");
  }
  if (!/^https?:\/\//i.test(ref.url || "")) throw new Error("角色卡缺少可读取的图片");
  const response = await fetch(ref.url, { signal });
  if (!response.ok || !response.body) throw new Error(`读取角色卡失败（HTTP ${response.status}）`);
  const chunks = [];
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > maxImageBytes) throw new Error("角色卡图片超过 64 MiB");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The character-sheet template has four horizontal panels. Decode exactly one frame and
// send only its left quarter to ComfyUI, including when the original file is animated.
async function firstPanel(bytes, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CANVAS_FFMPEG_PATH || "ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "pipe", "-i", "pipe:0",
      "-frames:v", "1", "-vf", "format=rgb24,crop=w=max(1\\,trunc(iw/4)):h=ih:x=0:y=0:exact=1",
      "-c:v", "png", "-f", "image2pipe", "pipe:1",
    ], { windowsHide:true, signal, timeout:30000, stdio:["pipe","pipe","ignore"] });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", chunk => {
      size += chunk.length;
      if (size > maxImageBytes) child.kill();
      else chunks.push(chunk);
    });
    child.on("error", () => reject(new Error("无法裁剪角色卡第一格，请检查 FFmpeg 是否可用")));
    child.on("close", code => {
      if (code !== 0 || !size || size > maxImageBytes) reject(new Error("角色卡第一格裁剪失败，请检查图片或重新绑定角色原图"));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.on("error", () => {}); // Decoder failure is reported by the exit status.
    child.stdin.end(bytes);
  });
}

export function firstPanelUpload(upload, firstPanelNodeIds = [], signal) {
  const ids = new Set(firstPanelNodeIds);
  return async (reference, name) => {
    if (!ids.has(reference.id)) return upload(reference, name);
    const png = await firstPanel(await imageBytes(reference, signal), signal);
    return upload({ ...reference, url:undefined, mimeType:"image/png", dataUrl:"data:image/png;base64," + png.toString("base64") }, name);
  };
}
