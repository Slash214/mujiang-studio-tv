import { nanoid } from "nanoid";
import { NODE_DEFAULT_SIZE } from "@/constant/canvas";
import { createCanvasNode } from "@/lib/canvas/canvas-project-domain";
import { CanvasNodeType, type CanvasNodeData } from "@/types/canvas";

export function buildCharacterSheetDraft(source: CanvasNodeData, model: string, template: string) {
    const prompt = template.replaceAll("{画风}", "电影级写实三维角色渲染，类似虚幻引擎5角色渲染，皮肤细腻真实，布料材质与刺绣细节清晰，边缘锐利干净");
    const { height } = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const child = createCanvasNode(CanvasNodeType.Image, {
        x: source.position.x + source.width / 2,
        y: source.position.y + source.height + 96 + height / 2,
    }, {
        characterSheetSourceId: source.id,
        characterSheetTemplate: prompt,
        characterTraits: source.metadata?.characterTraits,
        trimBorders: true,
        generationMode: "image",
        generationType: "edit",
        workflowProvider: "model",
        model,
        size: "3:2",
        quality: "high",
        count: 1,
        prompt,
        composerContent: prompt,
    });
    child.title = source.title.replace(/^角色_/, "") + "_四视图";
    if (source.parentId) child.parentId = source.parentId;
    return { child, connection: { id: nanoid(), fromNodeId: source.id, toNodeId: child.id } };
}
