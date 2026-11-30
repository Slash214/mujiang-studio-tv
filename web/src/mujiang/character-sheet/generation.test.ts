import assert from "node:assert/strict";
import { test } from "node:test";
import { buildNodeGenerationContext, resolveCanvasNodeGenerationPreview } from "@/components/canvas/canvas-node-generation";
import { buildGenerationConfig } from "@/lib/canvas/canvas-generation-config";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { prepareBackendGenerationTask } from "@/services/api/generation-task";
import { createModelChannel, defaultConfig } from "@/stores/use-config-store";
import { CanvasNodeType } from "@/types/canvas";
import { characterSheetIssue, characterSheetModel } from "./generation";

const image = (id: string) => ({ ...createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { storageKey: "resource:" + id }), id });
const costume = image("costume");
const face = image("face");
const sheet = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 }, { characterSheetSourceId: costume.id });
const nodes = [costume, sheet, face];
const edge = (fromNodeId: string) => ({ id: fromNodeId, fromNodeId, toNodeId: sheet.id });
const config = { ...defaultConfig, channels: [createModelChannel({ id: "fixture", models: ["gpt-image-2.5"] })] };
const prompt = "金簪，绯色长裙，金钗，绣鞋";

test("角色图保留原始图，用户手动连接的同脸图成为第一张请求图片", async () => {
    const single = buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id)], prompt, []);
    assert.deepEqual(single.referenceImages.map((image) => image.id), ["costume"]);
    const { referenceImages } = buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id), edge(face.id)], prompt, []);
    const selected = buildGenerationConfig(config, sheet, "image");
    const task = await prepareBackendGenerationTask({ mode: "image", prompt, config: selected, referenceImages });
    assert.equal(task.model, "fixture::gpt-image-2.5");
    const input = task.input!;
    assert.equal((input.config as typeof selected).size, "3:2");
    assert.equal((input.config as typeof selected).quality, "high");
    assert.deepEqual((input.referenceImages as Array<{storageKey:string}>).map((ref) => ref.storageKey), ["resource:face", "resource:costume"]);
});

test("模板预览和执行都阻止未填写的提示词、断开的原图", () => {
    for (const field of ["角色名", "服装", "标志物", "鞋"]) {
        const draft = prompt + "{" + field + "}";
        assert.ok(resolveCanvasNodeGenerationPreview(sheet, "image", draft, nodes, [edge(costume.id)], []).preflightError.includes(field));
        assert.throws(() => buildNodeGenerationContext(sheet.id, nodes, [edge(costume.id)], draft, []), /请先补全/);
    }
    assert.throws(() => buildNodeGenerationContext(sheet.id, nodes, [edge(face.id)], prompt, []), /原始参考图/);
    assert.equal(characterSheetIssue(prompt, 2), "");
    assert.equal(characterSheetModel({ ...config, channels: [] }), "");
    assert.doesNotThrow(() => buildNodeGenerationContext(costume.id, nodes, [], "{角色名}", []));
});
