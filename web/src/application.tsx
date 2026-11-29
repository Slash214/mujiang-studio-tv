import React from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "./styles/globals.css";
import "./styles/beeftv-local-overrides.css";
// MUJIANG: 幕匠加载画面品牌样式 (#T1)
import "./mujiang/styles/brand.css";
// 启动已启用的客户端插件包。
import "@/lib/plugins/builtin";
import { RouterProvider } from "react-router";

import { AppProviders } from "@/components/layout/app-providers";
import { installBackspaceNavigationGuard } from "@/lib/backspace-navigation-guard";
import { router } from "@/router";
import { registerBeforeReloadFlusher } from "@/services/desktop-runtime";
import { persistWorkspaceBeforeDesktopInstall } from "@/services/desktop-update";

installBackspaceNavigationGuard();
registerBeforeReloadFlusher(persistWorkspaceBeforeDesktopInstall);

document.body.style.fontFamily = '"SF Pro Display","SF Pro Text","PingFang SC","Microsoft YaHei","Helvetica Neue",sans-serif';

createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <AppProviders>
            <RouterProvider router={router} />
        </AppProviders>
    </React.StrictMode>,
);
