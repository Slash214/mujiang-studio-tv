import { expect, test } from "bun:test";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { buildCharacterSheetDraft } from "@/mujiang/character-sheet/create-node";
import { CanvasNodeType } from "@/types/canvas";

test.each([
    ["角色_周禾", "周禾_四视图", { content: "data:image/png;base64,image" }],
    ["备用角色_周禾", "备用角色_周禾_四视图", { storageKey: "resources/zh.png" }],
])("creates an editable four-view draft below %s", (title, expected, metadata) => {
    const source = createCanvasNode(CanvasNodeType.Image, { x: 20, y: 120 }, metadata);
    source.title = title;
    source.parentId = "cast";
    const prompt = "角色 {角色名}\n{服装}、{标志物}、{鞋}";
    const model = "local::gpt-image-2.5-flare";
    const { child, connection } = buildCharacterSheetDraft(source, model, prompt);
    expect(child.title).toBe(expected);
    expect(child.parentId).toBe(source.parentId);
    expect(child.position.y).toBeGreaterThan(source.position.y + source.height);
    expect(child.position.x + child.width / 2).toBe(source.position.x + source.width / 2);
    expect(child.metadata).toMatchObject({
        characterSheetSourceId: source.id, trimBorders: true, generationMode: "image", generationType: "edit", workflowProvider: "model",
        model, size: "3:2", quality: "high", count: 1, prompt, composerContent: prompt, status: "idle",
    });
    expect(source.metadata?.trimBorders).toBeUndefined();
    expect(child.metadata?.storageKey).toBeUndefined();
    expect(child.metadata?.content).toBeFalsy();
    expect(connection).toMatchObject({ fromNodeId: source.id, toNodeId: child.id });
});

test("prefills only the drawing style when creating a draft", () => {
    const source = createCanvasNode(CanvasNodeType.Image, { x: 0, y: 0 });
    const { child } = buildCharacterSheetDraft(source, "demo", "{角色名} {鞋} {画风}");
    expect(child.metadata?.prompt).toBe("{角色名} {鞋} 电影级写实三维角色渲染，类似虚幻引擎5角色渲染，皮肤细腻真实，布料材质与刺绣细节清晰，边缘锐利干净");
    expect(child.metadata?.composerContent).toBe(child.metadata?.prompt);
    expect(buildCharacterSheetDraft(source, "demo", "自定义水彩画风").child.metadata?.prompt).toBe("自定义水彩画风");
});
