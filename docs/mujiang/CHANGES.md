# 幕匠改动登记

## 本机 ComfyUI 协议插件（路线 B）

| 上游文件 | 改动 |
| --- | --- |
| `backend/internal/plugins/bootstrap.go` | 源码工作台启动时发现同级 `plugins/mujiang-comfyui` 并登记模块。 |
| `backend/internal/plugins/persist.go` | 只为随源码加载的幕匠提供方绑定当前工作区的工作流读取函数。 |
| `backend/internal/protocol/module.go` | 允许模块持有按调用读取工作区选项的函数。 |
| `backend/internal/generation/module_provider.go` | 目录请求传工作流摘要，提交传所选定义，查询沿用任务号。 |

幕匠新增代码在 `plugins/mujiang-comfyui/`、`backend/internal/mujiang/comfyui/`、`backend/internal/plugins/mujiang_comfyui_test.go` 和 `scripts/mujiang/migrate-comfyui-nodes.py`。

本次登记本地 ComfyUI 与幕匠品牌的 25 个文件。来源按上游 `v2.1.2` 核对，其中 14 个文件在上游已有，2 个由幕匠此前加入，9 个在本次新增。

| 文件 | 来源 | 本次改动 |
| --- | --- | --- |
| `backend/cmd/desktop/app.go` | 上游文件 | 桌面端的 GitHub 入口改为打开幕匠仓库。 |
| `backend/internal/app/comfyui_local.go` | 本地已有 | 本地执行前处理 Omni 参考素材，轮询、下载和媒体上传复用工作流与生成模块。 |
| `backend/internal/app/protocol_plugins.go` | 上游文件 | 在本地模式下构造本地工作区专用的插件服务。 |
| `backend/internal/app/workflow_provider.go` | 上游文件 | 补入工作流提供方已有字符串处理所需的 strings 导入。 |
| `backend/internal/generation/helpers.go` | 上游文件 | 导出 MediaFilename，供本地 ComfyUI 上传与通用媒体上传共用。 |
| `backend/internal/plugins/management.go` | 上游文件 | 在本地工作区把原生 ComfyUI 标为可用、已启用且可配置。 |
| `docs/content/docs/backend/local-development.mdx` | 上游文件 | 说明本地 ComfyUI 的默认启用方式，以及 FastH3 Omni 模板的参考素材和帧数限制。 |
| `web/index.html` | 上游文件 | 为页面设置幕匠标题、描述、网站图标和启动画面。 |
| `web/src/components/layout/workspace-sidebar-nav.tsx` | 上游文件 | 侧栏品牌图片不可用时显示“幕”字。 |
| `web/src/components/layout/workspace-sidebar-social-links.tsx` | 上游文件 | 侧栏社交区保留指向幕匠 GitHub 仓库的入口。 |
| `web/src/components/ui/aceternity/full-screen-loader.tsx` | 上游文件 | 全屏加载时显示品牌名称、标识和标语，路由加载时使用紧凑标识。 |
| `web/src/lib/canvas/canvas-generation-config.ts` | 上游文件 | 切换参考素材类型时保留节点已经选定的 Omni 工作流。 |
| `web/src/lib/canvas/comfyui-field-bindings.ts` | 本地已有 | 识别 Omni 节点，按顺序绑定视频和音频参考，并将参考槽位设为可选。 |
| `web/src/lib/model-capabilities.ts` | 上游文件 | 从选定的 Omni 工作流识别参考图、视频和音频的数量、大小及时长限制。 |
| `web/src/stores/use-appearance-store.ts` | 上游文件 | 设置幕匠默认品牌名称、明暗主题标识、页面元信息和网站图标。 |
| `web/src/styles/globals.css` | 上游文件 | 设置幕匠标识的遮罩、加载动画尺寸和品牌文字样式。 |
| `backend/internal/app/comfyui_omni.go` | 本地新增 | 校验 Omni 参考素材的数量与连线，并在任务图中移除未使用的参考节点。 |
| `backend/internal/app/comfyui_omni_test.go` | 本地新增 | 测试部分槽位输入、数量限制、模板与提示词保留，以及异常引用的拒绝行为。 |
| `backend/internal/plugins/local_workspace_test.go` | 本地新增 | 验证本地工作区的原生 ComfyUI 启用状态。 |
| `docs/mujiang/开发规范.md` | 本地新增 | 记录幕匠的上游同步、改动登记、数据保护和验证约定。 |
| `docs/mujiang/问题日志.md` | 本地新增 | 登记《既往》迁移、分镜、视频生成与审片时观察到的问题。 |
| `fixtures/workflows/fasth3-omni-r2v-8step.json` | 本地新增 | 提供可导入 ComfyUI 的 FastH3 Omni 八步多模态参考生视频模板。 |
| `web/public/mujiang-favicon.svg` | 本地新增 | 提供浏览器标签页使用的幕匠图标。 |
| `web/public/mujiang-logo.svg` | 本地新增 | 提供侧栏和加载画面使用的幕匠品牌标识。 |
| `web/test/comfyui-omni.test.ts` | 本地新增 | 验证 Omni 多模态参考槽的顺序、可选性及工作流配置归一化结果。 |
