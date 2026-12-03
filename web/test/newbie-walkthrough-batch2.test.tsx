import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";

import { WorkspaceSidebarNav } from "@/components/layout/workspace-sidebar-nav";
import { emptyUntitledWorkspaceCanvases } from "@/lib/canvas/canvas-workspace-project";
import { HomeDashboard } from "@/pages/home/home-dashboard";

type Canvas = { id: string; title?: string; canvasTitle?: string; createdAt: string; updatedAt: string; workspaceProjectId?: string; nodes: unknown[]; summaryOnly?: boolean; summaryNodeCount?: number };
const canvas = (id: string, extra: Partial<Canvas> = {}): Canvas => ({ id, title: "未命名项目", createdAt: `2026-12-0${id.length}T00:00:00.000Z`, updatedAt: "2026-12-03T00:00:00.000Z", nodes: [], ...extra });

describe("画布库清理空白画布（走查 #8）", () => {
    test("只选中整组空白且保留默认标题的画布，保护已命名的子画布", () => {
        const canvases = [
            canvas("empty-a"),
            canvas("empty-b", { title: "未命名工作区" }),
            canvas("empty-b-2", { workspaceProjectId: "empty-b", title: "画布 2" }),
            canvas("named", { title: "图灵测试的盲区·主画布" }),
            canvas("untitled-root"),
            canvas("named-child", { workspaceProjectId: "untitled-root", canvasTitle: "第二场·仓库" }),
            canvas("named-prefix", { title: "未命名之城" }),
            canvas("has-node", { nodes: [{}] }),
            canvas("sibling-root"),
            canvas("sibling-busy", { workspaceProjectId: "sibling-root", nodes: [{}] }),
            // 只拿到摘要、不知道节点数的画布不算空，宁可漏选不误删。
            canvas("summary-unknown", { summaryOnly: true }),
            canvas("summary-empty", { summaryOnly: true, summaryNodeCount: 0 }),
        ];
        const result = emptyUntitledWorkspaceCanvases(canvases);
        expect(result.projectCount).toBe(3);
        expect([...result.canvasIds].sort()).toEqual(["empty-a", "empty-b", "empty-b-2", "summary-empty"]);
    });
});

describe("侧栏与首页入口（走查 #2、#7、#8）", () => {
    test("「新建项目」打开短剧项目创建，「项目」「画布」分开", () => {
        const html = renderToStaticMarkup(<MemoryRouter initialEntries={["/"]}><WorkspaceSidebarNav collapsed={false} onNavigate={() => undefined} onOpenSearch={() => undefined} onExpand={() => undefined} onCollapse={() => undefined} /></MemoryRouter>);
        const link = (title: string) => html.match(new RegExp(`<a[^>]*href="([^"]+)"[^>]*>(?:(?!</a>).)*?>${title}<`))?.[1];
        expect(link("新建项目")).toBe("/projects?create=1");
        expect(link("项目")).toBe("/projects");
        expect(link("画布")).toBe("/canvas");
    });

    test("首页快捷入口叫「幕匠 Agent」，最近列表是画布并链到画布库", () => {
        const html = renderToStaticMarkup(<MemoryRouter><HomeDashboard projects={[]} loading={false} /></MemoryRouter>);
        expect(html).toContain("幕匠 Agent");
        expect(html).not.toContain("Beef Agent");
        expect(html).toMatch(/<h2>最近画布<\/h2><a[^>]*href="\/canvas"/);
    });
});
