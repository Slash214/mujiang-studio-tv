import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Navigate, Outlet, useLocation, useNavigate, useParams } from "react-router";

import { createWorkspaceRouter } from "@/lib/app-routing";
import "@/lib/plugins/builtin";
import { syncActiveClientPlugins } from "@/lib/plugins/plugin-client-loader";
import { setPluginHostNavigator } from "@/lib/plugins/plugin-host-runtime";
import { usePluginSlot } from "@/lib/plugins/slot-registry";
import { FullScreenLoader, WorkspaceRouteLoader } from "@/components/ui/aceternity/full-screen-loader";
import { loadAgentsPage, loadAssetsPage, loadCanvasPage, loadCanvasProjectPage, loadHomePage, loadProjectDetailPage, loadProjectsPage } from "@/lib/workspace-route-modules";
import { projectRouteCanvasRedirect } from "@/lib/project-route";
import { CanvasRefreshShell } from "@/pages/canvas/canvas-refresh-shell";
import RouteErrorPage from "@/pages/route-error";

const AgentsPage = lazy(loadAgentsPage);
const AssetsPage = lazy(loadAssetsPage);
const HomePage = lazy(loadHomePage);
const CanvasPage = lazy(loadCanvasPage);
const CanvasProjectPage = lazy(loadCanvasProjectPage);
const NotFound = lazy(() => import("@/pages/not-found"));
const PluginsPage = lazy(() => import("@/pages/plugins"));
const ProjectDetailPage = lazy(loadProjectDetailPage);
const ProjectsPage = lazy(loadProjectsPage);
const SettingsPage = lazy(() => import("@/pages/settings"));
const SkillsPage = lazy(() => import("@/pages/skills"));
const UserLayout = lazy(() => import("@/layouts/user-layout"));
const RequireFeature = lazy(() => import("@/components/workspace/require-feature").then((module) => ({ default: module.RequireFeature })));

function deferred(element: ReactNode) {
    return <Suspense fallback={<WorkspaceRouteLoader />}>{element}</Suspense>;
}

function fullScreenDeferred(element: ReactNode) {
    return <Suspense fallback={<FullScreenLoader label="正在打开创作空间" detail="准备当前页面" />}>{element}</Suspense>;
}

function WorkspaceLayout() {
    const { pathname } = useLocation();
    const navigate = useNavigate();
    useEffect(() => {
        setPluginHostNavigator((targetPath) => {
            void navigate(targetPath);
        });
        return () => {
            setPluginHostNavigator(null);
        };
    }, [navigate]);
    const isCanvasProjectRoute = pathname.startsWith("/canvas/");
    const fallback = isCanvasProjectRoute ? <CanvasRefreshShell /> : <FullScreenLoader label="正在打开创作空间" detail="准备当前页面" />;
    return <Suspense fallback={fallback}><UserLayout><Outlet /></UserLayout></Suspense>;
}

function LocalAwareProjectRoute() {
    const canvasRedirect = projectRouteCanvasRedirect(useParams());
    if (canvasRedirect) return <Navigate to={canvasRedirect} replace />;
    return deferred(<ProjectDetailPage />);
}

function LegacyProjectAliasRoute() {
    const { projectId, "*": rest } = useParams();
    return <Navigate to={`/projects/${projectId}${rest ? `/${rest}` : ""}`} replace />;
}

function PluginHostPageRoute() {
    const { pluginId = "", "*": subpath = "" } = useParams();
    useEffect(() => {
        syncActiveClientPlugins();
    }, [pluginId]);
    const pageEntries = usePluginSlot("app.page");
    const normalizedSubpath = subpath.replace(/^\/+|\/+$/g, "");
    const matched =
        pageEntries.find(
            (entry) =>
                entry.pluginId === pluginId &&
                (entry.payload.path || "").replace(/^\/+|\/+$/g, "") === normalizedSubpath,
        ) ?? pageEntries.find((entry) => entry.pluginId === pluginId);

    if (!matched) {
        return deferred(<NotFound />);
    }
    const PageComp = matched.payload.component;
    return deferred(<PageComp pluginId={pluginId} subpath={normalizedSubpath} />);
}

/**
 * DEV 专用实验室路由。
 *
 * lazy(() => import(...)) 写在函数体内，而不是模块顶层常量：
 * 生产构建时 import.meta.env.DEV 被替换为 false，本函数随之不可达，
 * 摇树会连同其中的动态 import 一起删除，实验室代码不进入生产依赖图。
 * 若把 lazy 提到模块顶层，动态 import 会被静态分析成真实 chunk 并打进 dist。
 */
function devRoutes() {
    const FolderPreviewLab = lazy(() => import("@/pages/dev/folder-preview-lab"));
    const DirectorReproLab = lazy(() => import("@/pages/dev/director-repro-lab"));
    const AssistantPanelLab = lazy(() => import("@/pages/dev/assistant-panel-lab"));
    return [
        { path: "/dev/folders", element: fullScreenDeferred(<FolderPreviewLab />), errorElement: <RouteErrorPage /> },
        { path: "/dev/director-repro", element: fullScreenDeferred(<DirectorReproLab />), errorElement: <RouteErrorPage /> },
        { path: "/dev/assistant-panel", element: fullScreenDeferred(<AssistantPanelLab />), errorElement: <RouteErrorPage /> },
    ];
}

export const router = createWorkspaceRouter([
    ...(import.meta.env.DEV ? devRoutes() : []),
    {
        element: <WorkspaceLayout />,
        errorElement: <RouteErrorPage />,
        children: [
            { path: "/", element: deferred(<HomePage />) },
            {
                path: "/tasks",
                // 任务页暂不开放，保留路由以避免旧链接进入半成品界面。
                element: <Navigate to="/" replace />,
            },
            { path: "/assets", element: deferred(<AssetsPage />) },
            { path: "/skills", element: deferred(<SkillsPage />) },
            { path: "/skill", element: <Navigate to="/skills" replace /> },
            { path: "/skills/reference", element: <Navigate to="/" replace /> },
            {
                path: "/plugins",
                element: <RequireFeature feature="pluginCenterEnabled">{deferred(<PluginsPage />)}</RequireFeature>,
            },
            {
                path: "/plugins/eagle",
                element: <Navigate to="/p/beeftv-plugin-eagle-asset-connector" replace />,
            },
            {
                path: "/p/eagle-asset-connector",
                element: <Navigate to="/p/beeftv-plugin-eagle-asset-connector" replace />,
            },
            {
                path: "/p/:pluginId",
                element: <RequireFeature feature="pluginCenterEnabled"><PluginHostPageRoute /></RequireFeature>,
            },
            {
                path: "/p/:pluginId/*",
                element: <RequireFeature feature="pluginCenterEnabled"><PluginHostPageRoute /></RequireFeature>,
            },
            { path: "/settings", element: deferred(<SettingsPage />) },
            { path: "/agents", element: deferred(<AgentsPage />) },
            // 项目库：按短剧项目列出（章节、画布、资产进度），新建项目走「名称 → 画幅 → 画风 → 导入剧本」。
            // 画布库仍在 /canvas。单数 `/project` 是旧入口，渲染同一个项目库。
            {
                path: "/projects",
                element: deferred(<ProjectsPage />),
            },
            {
                path: "/project",
                element: deferred(<ProjectsPage />),
            },
            {
                path: "/projects/:projectId",
                element: <LocalAwareProjectRoute />,
            },
            { path: "/project/:projectId", element: <LegacyProjectAliasRoute /> },
            { path: "/project/:projectId/*", element: <LegacyProjectAliasRoute /> },
            {
                path: "/projects/:projectId/:view",
                element: <LocalAwareProjectRoute />,
            },
            {
                path: "/projects/:projectId/chapters/:chapterId",
                element: <LocalAwareProjectRoute />,
            },
            {
                path: "/projects/:projectId/workflow/:unitId/:stage",
                element: <LocalAwareProjectRoute />,
            },
            { path: "/canvas", element: deferred(<CanvasPage />) },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
        ],
    },
    { path: "*", element: fullScreenDeferred(<NotFound />) },
]);
