import { expect, test } from "bun:test";
import { canvasWorkspaceDisplayTitle } from "@/lib/canvas/canvas-workspace-project";

test("画布顶栏为未命名画布显示项目名，独立画布显示工作区占位名", () => {
    expect(canvasWorkspaceDisplayTitle("未命名项目", "既往")).toBe("既往");
    expect(canvasWorkspaceDisplayTitle("未命名项目", undefined)).toBe("未命名工作区");
});
