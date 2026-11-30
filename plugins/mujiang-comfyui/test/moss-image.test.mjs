import test from "node:test";
import assert from "node:assert/strict";
import template from "../workflows/moss-image-t2i.api.json" with { type: "json" };
import { prepareMossImage } from "../lib/moss-image.mjs";

const info = Object.fromEntries(
  [
    ...Object.values(template).map((n) => n.class_type),
    "MOSSImageLayoutPrompt",
    "CreateBoundingBoxes",
  ].map((type) => [type, {}]),
);
const req = (options = {}, rest = {}) => ({
  model: "moss-image-t2i-bbox",
  prompt: "海报《剑破云霄》",
  providerOptions: { "mujiang-comfyui": options },
  ...rest,
});

test("MOSS uses the optimized local T2I graph without an edit or prompt enhancer", async () => {
  const { graph, outputs } = await prepareMossImage(req({ seed: 9001 }), info);
  assert.deepEqual(outputs, ["12"]);
  assert.equal(graph["12"].class_type, "SaveImage");
  assert.deepEqual(graph["12"].inputs.images, ["11", 0]);
  assert.equal(graph["1"].inputs.unet_name, "moss_image_sft_bf16.safetensors");
  assert.equal(graph["2"].inputs.lora_name, "KOOK-MOSS-SFT-观澜.safetensors");
  assert.equal(graph["4"].inputs.clip_name, "qwen3.5_9b_w4a8_gptq.safetensors");
  assert.equal(graph["5"].inputs.vae_name, "flux2-vae.safetensors");
  assert.deepEqual(graph["3"].inputs, {
    model: ["2", 0],
    double_layers: "",
    single_layers: "22",
    start_percent: 0,
    end_percent: 0.5,
  });
  const { steps, cfg, seed, sampler_name, scheduler } = graph["10"].inputs;
  assert.deepEqual(
    [steps, cfg, seed, sampler_name, scheduler],
    [25, 3, 9001, "er_sde", "simple"],
  );
  assert.equal(graph["6"].inputs.text, "海报《剑破云霄》");
  assert.deepEqual(graph["9"].inputs, {
    width: 2560,
    height: 1440,
    batch_size: 1,
  });
  assert.ok(
    !Object.values(graph).some((n) =>
      [
        "TextGenerate",
        "CreateBoundingBoxes",
        "TextEncodeMOSSImageEdit",
      ].includes(n.class_type),
    ),
  );
});

test("pixel layout reaches conditioning with exact Chinese text and global character indices", async () => {
  const boxes = [
    {
      kind: "text",
      x: 20,
      y: 20,
      width: 800,
      height: 102,
      description: "题名",
      text: "剑破云霄",
    },
    {
      kind: "character",
      x: 45,
      y: 128,
      width: 240,
      height: 700,
      description: "左侧剑客",
    },
    {
      kind: "object",
      x: 680,
      y: 300,
      width: 200,
      height: 260,
      description: "远山",
    },
    {
      kind: "text",
      x: 75,
      y: 832,
      width: 850,
      height: 76,
      description: "集数",
      text: "第一集 · 仙门试炼",
    },
  ];
  const { graph } = await prepareMossImage(
    req({ width: 1664, height: 928, boxes, slg: false, loraStrength: 0 }),
    info,
  );
  assert.deepEqual(graph.boxes.inputs.editor_state.__value__[1], {
    x: 45,
    y: 128,
    width: 240,
    height: 700,
    metadata: { type: "obj", desc: "左侧剑客" },
  });
  assert.equal(
    graph.boxes.inputs.editor_state.__value__[3].metadata.text,
    "第一集 · 仙门试炼",
  );
  assert.deepEqual(graph.layout.inputs, {
    prompt: "海报《剑破云霄》",
    element: ["boxes", 2],
    width: 1664,
    height: 928,
    character_boxes: "2",
  });
  assert.deepEqual(graph["6"].inputs.text, ["layout", 0]);
  assert.deepEqual(graph["10"].inputs.model, ["1", 0]);
  assert.equal(graph["3"], undefined);
  assert.equal(graph["2"], undefined);
  assert.equal(template["6"].inputs.text, "");
});

test("MOSS rejects out-of-canvas boxes, references and absent weights or layout nodes before submission", async () => {
  const box = {
    kind: "text",
    x: 2560,
    y: 0,
    width: 16,
    height: 16,
    text: "集",
    description: "文字",
  };
  await assert.rejects(
    prepareMossImage(req({ boxes: [box] }), info),
    /布局框 1/,
  );
  await assert.rejects(
    prepareMossImage(req({}, { images: [{}] }), info),
    /只接受/,
  );
  await assert.rejects(
    prepareMossImage(req({ width: 1234, height: 721 }), info),
    /16/,
  );
  const partial = { ...info };
  delete partial.CreateBoundingBoxes;
  await assert.rejects(
    prepareMossImage(req({ boxes: [{ ...box, x: 0 }] }), partial),
    /CreateBoundingBoxes/,
  );
  await assert.rejects(
    prepareMossImage(req(), {
      ...info,
      VAELoader: {
        input: {
          required: { vae_name: ["COMBO", { options: ["other.safetensors"] }] },
        },
      },
    }),
    /flux2-vae/,
  );
  const { graph } = await prepareMossImage(req(), {
    ...info,
    VAELoader: {
      input: { required: { vae_name: [["Flux2/flux2-vae.safetensors"]] } },
    },
  });
  assert.equal(graph["5"].inputs.vae_name, "Flux2/flux2-vae.safetensors");
});

test("MOSS accepts 4MP, portrait, and documented comparison sizes", async () => {
  for (const [width, height] of [
    [2560, 1440],
    [1440, 2560],
    [2688, 1536],
    [1920, 1088],
    [1664, 928],
  ]) {
    const { graph } = await prepareMossImage(req({ width, height }), info);
    assert.deepEqual(graph["9"].inputs, { width, height, batch_size: 1 });
  }
  const { graph } = await prepareMossImage(
    req({}, { aspectRatio: "9:16" }),
    info,
  );
  assert.deepEqual(graph["9"].inputs, {
    width: 1440,
    height: 2560,
    batch_size: 1,
  });
});
