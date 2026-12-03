import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { CanvasProjectSidebar } from "@/components/canvas/canvas-project-sidebar";
import { CanvasLinkedProjectEmptyState } from "@/components/canvas/canvas-short-drama-entry";
import { StoryboardSplitProgress } from "@/components/canvas/storyboard-split-progress";
import { projectRouteCanvasRedirect } from "@/lib/project-route";
import type { ProjectDetail } from "@/services/api/projects";

function render(node: React.ReactNode) {
    return renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider>);
}

const emptyProject = { project: { id: "project-1", name: "图灵测试的盲区" }, units: [], assets: [] } as unknown as ProjectDetail;

describe("项目页路由（走查 #4）", () => {
    test("带子页面的项目地址打开项目页，不再当画布 ID 跳到 /canvas", () => {
        expect(projectRouteCanvasRedirect({ projectId: "project-1", view: "settings" })).toBeUndefined();
        expect(projectRouteCanvasRedirect({ projectId: "project-1", chapterId: "chapter-1" })).toBeUndefined();
        expect(projectRouteCanvasRedirect({ projectId: "project-1", unitId: "unit-1" })).toBeUndefined();
        // 只带 ID 的旧地址仍是画布别名。
        expect(projectRouteCanvasRedirect({ projectId: "canvas-1" })).toBe("/canvas/canvas-1");
    });
});

describe("画布左栏（走查 #3、#6）", () => {
    const html = render(<CanvasProjectSidebar projectId="project-1" detail={emptyProject} onAddChapter={() => undefined} onLocateStyle={() => undefined} onOpenAssets={() => undefined} />);

    test("没设画风时「尚未设置画风」是可点的链接，直接打开画风选择", () => {
        expect(html).toContain('href="/projects/project-1/settings?pick=style"');
        expect(html).toContain("点击选择画风");
        expect(html).not.toMatch(/<button[^>]*disabled[^>]*>[\s\S]*?尚未设置画风/);
    });

    test("剧情章节有「导入剧本 / 新建章节」入口", () => {
        expect(html.match(/href="\/projects\/project-1\/chapters"/g)?.length).toBe(2);
        expect(html).toContain("导入剧本 / 新建章节");
        expect(html).toContain("还没有章节");
    });
});

describe("空画布引导卡（走查 #5、#14）", () => {
    const props = { projectId: "project-1", projectName: "图灵测试的盲区", onStartFromScript: () => undefined, onAddFirstChapter: () => undefined, onOpenAssets: () => undefined, onAddText: () => undefined };

    test("没有章节时不再出现灰掉的「添加首章」，改为导入剧本入口并给出原因", () => {
        const html = render(<CanvasLinkedProjectEmptyState {...props} hasChapter={false} />);
        expect(html).not.toContain("disabled");
        expect(html).not.toContain("添加首章");
        expect(html).toContain('href="/projects/project-1/chapters"');
        expect(html).toContain("项目还没有章节");
        expect(html).toContain("从剧本开始（分镜脚本）");
    });

    test("有章节时仍可添加首章", () => {
        const html = render(<CanvasLinkedProjectEmptyState {...props} hasChapter />);
        expect(html).toContain("添加首章");
        expect(html).toContain("从剧本开始（分镜脚本）");
        expect(html).not.toContain("项目还没有章节");
    });
});

test("拆分中显示进度与已用时间（走查 #12）", () => {
    const startedAt = new Date(Date.now() - 42_000).toISOString();
    const html = renderToStaticMarkup(<StoryboardSplitProgress stage="生成中" startedAt={startedAt} color="red" muted="gray" background="white" />);
    expect(html).toContain('role="status"');
    expect(html).toContain("正在拆分镜头 · 生成中");
    expect(html).toMatch(/已用 4[2-3] 秒/);
});
