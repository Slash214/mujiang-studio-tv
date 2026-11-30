import { randomInt } from "node:crypto";
import template from "../workflows/moss-image-t2i.api.json" with { type: "json" };

function imageSize(options, request) {
  if (options.width !== undefined || options.height !== undefined) {
    const { width, height } = options;
    if (
      ![width, height].every(
        (n) => Number.isSafeInteger(n) && n >= 16 && n <= 16384 && n % 16 === 0,
      ) ||
      width * height > 2688 * 1536
    )
      throw new Error("MOSS 宽高须为 16 的倍数且总像素不超过 2688×1536");
    return { width, height };
  }
  const aspect = request.aspectRatio || "16:9";
  const sizes = {
    "16:9": [2560, 1440],
    "9:16": [1440, 2560],
    "1:1": [1024, 1024],
    "4:3": [1664, 1248],
    "3:4": [1248, 1664],
  };
  if (!(aspect in sizes)) throw new Error("请为所选 MOSS 画幅指定宽、高");
  const [width, height] = sizes[aspect];
  return { width, height };
}

function layoutBoxes(boxes, width, height) {
  if (!Array.isArray(boxes)) throw new Error("MOSS 布局框必须为数组");
  const characters = [];
  const state = boxes.map((box, index) => {
    const error = (message) =>
      new Error("MOSS 布局框 " + (index + 1) + "：" + message);
    if (!box || !["character", "object", "text"].includes(box.kind))
      throw error("类型须为角色、物体或文字");
    const { x, y, width: w, height: h } = box;
    if (
      ![x, y, w, h].every(Number.isSafeInteger) ||
      x < 0 ||
      y < 0 ||
      w <= 0 ||
      h <= 0 ||
      x + w > width ||
      y + h > height
    )
      throw error("请输入画面内的整数像素位置和正宽高");
    if (typeof box.description !== "string" || !box.description.trim())
      throw error("缺少构图描述");
    const metadata = {
      type: box.kind === "text" ? "text" : "obj",
      desc: box.description.trim(),
    };
    if (box.kind === "text") {
      if (typeof box.text !== "string" || !box.text.trim())
        throw error("缺少要绘制的文字");
      metadata.text = box.text;
    }
    if (box.kind === "character") characters.push(index + 1);
    return { x, y, width: w, height: h, metadata };
  });
  return { state, characters };
}

function preflight(graph, info) {
  const missing = [
    ...new Set(Object.values(graph).map((n) => n.class_type)),
  ].filter((type) => !info?.[type]);
  if (missing.length)
    throw new Error("MOSS 工作流缺少 ComfyUI 节点：" + missing.join("、"));
  for (const node of Object.values(graph)) {
    for (const [key, value] of Object.entries(node.inputs)) {
      if (!["unet_name", "lora_name", "clip_name", "vae_name"].includes(key))
        continue;
      const schema = info[node.class_type].input?.required?.[key];
      const choices = Array.isArray(schema?.[0])
        ? schema[0]
        : schema?.[1]?.options;
      if (!Array.isArray(choices) || choices.includes(value)) continue;
      const matches = choices.filter(
        (name) =>
          typeof name === "string" && name.split(/[\\/]/).at(-1) === value,
      );
      if (matches.length !== 1)
        throw new Error("MOSS 模型文件缺失或存在多个同名文件：" + value);
      node.inputs[key] = matches[0];
    }
  }
}

export async function prepareMossImage(request, info) {
  if (
    (request.images?.length ?? 0) ||
    (request.videos?.length ?? 0) ||
    (request.audios?.length ?? 0)
  )
    throw new Error("MOSS 文生图和 BBox 海报只接受提示词和布局框");
  if (typeof request.prompt !== "string" || !request.prompt.trim())
    throw new Error("请填写 MOSS 图像提示词");
  const options = request.providerOptions?.["mujiang-comfyui"] ?? {};
  const { width, height } = imageSize(options, request);
  const { state, characters } = layoutBoxes(options.boxes ?? [], width, height);
  const seed = options.seed ?? randomInt(2 ** 48 - 1);
  const strength = options.loraStrength ?? 1;
  if (!Number.isSafeInteger(seed) || seed < 0)
    throw new Error("MOSS 种子须为非负安全整数");
  if (!Number.isFinite(strength) || strength < 0 || strength > 1)
    throw new Error("MOSS LoRA 强度须为 0–1");
  if (options.slg !== undefined && typeof options.slg !== "boolean")
    throw new Error("MOSS SLG 开关无效");
  const count = request.imageCount ?? 1;
  if (!Number.isSafeInteger(count) || count < 1)
    throw new Error("MOSS 生图数量无效");
  const graph = structuredClone(template);
  graph["6"].inputs.text = request.prompt;
  graph["10"].inputs.seed = seed;
  Object.assign(graph["9"].inputs, { width, height, batch_size: count });
  let model = ["1", 0];
  if (strength > 0) {
    graph["2"].inputs.strength_model = strength;
    model = ["2", 0];
  } else delete graph["2"];
  if (options.slg !== false) {
    graph["3"].inputs.model = model;
    model = ["3", 0];
  } else delete graph["3"];
  graph["10"].inputs.model = model;
  if (state.length) {
    // ComfyUI reserves bare arrays for links; widget arrays travel under __value__.
    graph.boxes = {
      class_type: "CreateBoundingBoxes",
      inputs: { width, height, editor_state: { __value__: state } },
    };
    graph.layout = {
      class_type: "MOSSImageLayoutPrompt",
      inputs: {
        prompt: request.prompt,
        element: ["boxes", 2],
        width,
        height,
        character_boxes: characters.join(","),
      },
    };
    graph["6"].inputs.text = ["layout", 0];
  }
  preflight(graph, info);
  return { graph, outputs: ["12"] };
}
