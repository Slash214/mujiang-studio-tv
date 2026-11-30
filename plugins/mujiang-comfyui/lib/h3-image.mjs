import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";

const templates = new Map(["h3-image-t2i", "h3-image-edit"].map(id => [
  id, JSON.parse(readFileSync(new URL("../workflows/" + id + ".api.json", import.meta.url), "utf8")),
]));
const sizes = new Map([
  ["16:9", [2560, 1440]], ["16:9-2k", [2560, 1440]], ["2560x1440", [2560, 1440]],
  ["9:16", [1440, 2560]], ["9:16-2k", [1440, 2560]], ["1440x2560", [1440, 2560]],
  ["4mp", [2688, 1536]], ["2688x1536", [2688, 1536]],
]);

function picturePrompt(prompt, count) {
  const mentioned = new Set();
  const mapped = prompt.replace(/<(?:picture\s+|image[_\s]+)(\d+)>|(?:图片|图)\s*([1-9]\d*)(?!\d)/gi, (_, tagged, numbered) => {
    const index = Number(tagged ?? numbered);
    if (index < 1 || index > count) throw new Error("提示词引用了未上传的参考图 " + index);
    mentioned.add(index);
    return "<Picture " + index + ">";
  });
  const missing = Array.from({ length: count }, (_, i) => i + 1).filter(i => !mentioned.has(i));
  return missing.length ? missing.map(i => "<Picture " + i + ">").join(" ") + "\n" + mapped : mapped;
}

export async function prepareH3Image(request, info, upload) {
  const edit = request.model === "h3-image-edit";
  const images = request.images ?? [];
  if (images.some(image => image.role === "mask") || request.videos?.length || request.audios?.length)
    throw new Error("H3-Image 仅支持图片参考");
  if (edit && (images.length < 1 || images.length > 6)) throw new Error("H3-Image 编辑需要 1 至 6 张参考图");
  if (!edit && images.length) throw new Error("文生图无需参考图，请选择 H3-Image 多图参考编辑");
  if (request.imageCount > 1) throw new Error("H3-Image 每次任务生成一张图片");
  const prompt = String(request.prompt ?? "").trim();
  if (!prompt) throw new Error("请输入 H3-Image 提示词");
  const options = request.providerOptions?.["mujiang-comfyui"] ?? {};
  const rawSize = String(options.imageSize || request.size || request.aspectRatio || "16:9").toLowerCase().replace(/\s/g, "").replace("×","x");
  const size = sizes.get(rawSize);
  if (!size) throw new Error("H3-Image 支持 2560×1440、1440×2560、2688×1536 三种尺寸");
  const graph = structuredClone(templates.get(request.model));
  const cond = graph["5"].inputs;
  [cond.width, cond.height] = size;
  cond.prompt = edit ? picturePrompt(prompt, images.length) : prompt;
  const seed = options.seed ?? randomInt(0, 2 ** 46);
  if (!Number.isSafeInteger(seed) || seed < 0) throw new Error("H3-Image 种子必须是非负安全整数");
  graph["7"].inputs.seed = seed;
  if (edit && options.anchor_layout === true) cond.vae = ["3", 0];
  if (edit && options.anchor_layout != null && typeof options.anchor_layout !== "boolean")
    throw new Error("构图锚定开关无效");
  // The exported edit graph has two example LoadImage slots. Rebuild just the
  // connected slots, in request order; never submit a blank or unused image.
  if (edit) {
    for (const slot of [1, 2]) {
      delete graph[String(10 + slot)];
      delete cond["images.image_" + slot];
    }
    for (let index = 1; index <= images.length; index++) {
      const id = String(10 + index);
      graph[id] = {class_type:"LoadImage", inputs:{image:""}};
      cond["images.image_" + index] = [id,0];
    }
  }
  const missing = [...new Set(Object.values(graph).map(node => node.class_type))].filter(type => !info?.[type]);
  if (missing.length) throw new Error("ComfyUI 缺少 H3-Image 工作流节点：" + missing.join("、"));
  const prefix = String(request.extra?.idempotencyKey || randomInt(0, 2 ** 46)).replace(/[^\w-]/g, "").slice(0, 40);
  for (const [i, reference] of images.entries()) {
    const file = await upload(reference, prefix + "-h3-picture-" + (i + 1));
    graph[String(11 + i)].inputs.image = file.annotated;
  }
  return {graph,outputs:["9"]};
}
