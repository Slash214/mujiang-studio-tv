# 幕匠改动登记

T1 同步上游 `54cd1c77`（路线 B）之后的登记。和上游一致的文件已从上游改动表去掉，包括两份 README、`docs/content/docs/backend/local-development.mdx`，以及路线 B 下不再分叉的 ComfyUI / 工作流文件。行号以 PR #12 的清单为准。

## 上游文件改动

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `.github/workflows/publish-images.yml` | 25 | fork 不发布镜像。 |
| `backend/cmd/desktop/app.go` | 176 | 桌面端打开幕匠仓库。 |
| `backend/internal/workspace/provider_config.go` | 工作区模型配置读写 | 第 180 行的保存钩子调用幕匠渠道登记函数；保存启用的 ComfyUI 工作流时，在同一修订内补入幕匠视频渠道。离线迁移复用 `workspace/mujiang_comfyui.go` 的转换，并通过只读接口取得脱敏的已存字段及对应修订号。 |
| `backend/cmd/server/main.go` | 33、69 | 本机开发会话（13000/18080）读取启动配置，并向代理交接临时凭据。 |
| `web/index.html` | 7、25 | 幕匠标题、描述、图标和启动画面；同时保留上游的 `<base>` 与 `globals.css` 链接。 |
| `web/src/components/canvas/canvas-node-prompt-panel-controls.tsx` | 视频节点设置入口 | 幕匠工作流使用插件提供的时长档位与横竖画幅。 |
| `web/src/pages/settings/index.tsx` | 设置页入口 | 引入本机生成面板并接入页签类型、路由校验和导航。 |
| `web/src/lib/canvas/canvas-generation-config.ts` | buildGenerationConfig | 队列预检与执行器按首帧重新解析幕匠分镜模型。 |
| `web/src/pages/canvas/use-canvas-storyboard.ts` | 分镜批量视频与行编辑 | 整段重写两个批量入口，统一逐行预估和入队，避免全局模型覆盖已有选择或清除首帧。 |
| `web/src/application.tsx` | 6 | 引入幕匠品牌样式。 |
| `web/vite.config.ts` | 22、105、117 | 本机开发会话、默认代理 18080、禁止读 `.local`。 |
| `web/src/components/layout/workspace-sidebar-nav.tsx` | 91 | 品牌图不可用时显示“幕”。 |
| `web/src/components/layout/workspace-sidebar-social-links.tsx` | 110 | GitHub 入口指向幕匠仓库，地址在 `web/src/mujiang/brand.ts`。 |
| `web/src/components/ui/aceternity/full-screen-loader.tsx` | 15、44 | 加载画面使用幕匠品牌名、标语和紧凑标识。 |
| `web/src/lib/model-protocols.ts` | 166 | `wan` 生图模型不要被判成视频。 |
| `web/src/services/workspace-resource-storage.ts` | 4、14 | M13：幕匠共享工作区使用后端资源库、素材库和文件夹接口。 |
| `web/test/helpers/localforage-bun-preload.ts` | 5–6 | M13：Bun 测试默认使用上游存储策略，幕匠专项用例显式切换。此配置仅由测试运行器加载。 |
| `web/src/pages/canvas/use-canvas-upload.ts` | 34–35、242、278、311–319、348 | M13：根据工作区保存策略区分本地缓存、等待后端保存和后端已保存。 |
| `web/src/pages/canvas/canvas-upload-asset-payload.ts` | 8–9、23 | M13：向画布插入图片、视频或音频前，核对资源引用并处理需要补传的原件。 |
| `web/src/pages/canvas/use-canvas-upload-dnd.ts` | 13–14、188–192、203、211 | M13：在线地址与素材选择器共用原件读取逻辑。获取失败时保留现有节点，提示重新选择源文件。 |
| `web/src/stores/use-appearance-store.ts` | 10、130、164 | 默认品牌名、未配置时的图标、工作室标识。常量取自 `web/src/mujiang/brand.ts`。 |
| `web/src/mujiang/styles/brand.css` | 1 | 幕匠加载画面标识、遮罩和品牌文字。入口是 `application.tsx:6`。 |
| `web/package.json` | 无法注释 | `dev`、`dev:slim`、`start` 使用 13000 端口。 |
| `scripts/start-local.ps1` | 无标注 | 保留本机 13000/18080/8188 启动脚本。预案要求的文件顶部标注还没有写。 |

## 幕匠新增

| 文件 | 说明 |
| --- | --- |
| `backend/cmd/server/dev_desktop.go`、`dev_desktop_test.go` | 本机开发会话的配置读取和交接。调用点在 `main.go`。 |
| `web/dev-desktop-proxy.mjs`、`web/test/dev-desktop-proxy.test.ts` | Vite 开发代理读取本机开发会话。 |
| `web/src/mujiang/brand.ts` | 幕匠品牌名、图标、GitHub 地址和标语。 |
| `web/src/mujiang/styles/brand.css` | 见上游文件改动表。 |
| `web/src/mujiang/storyboard/video-defaults.ts`、`video-defaults.test.ts` | 按节点和首帧选择视频模型，保留编辑过的节点时长。 |
| `backend/internal/mujiang/comfyui/` | PR #10 的目录、参数和帧数取整草稿，供插件 PR 接着用。 |
| `scripts/prepare-qwen-image-workflows.mjs` | 准备 Qwen 生图工作流。 |
| `fixtures/workflows/fasth3-omni-r2v-8step.json` | FastH3 Omni 八步参考生视频模板。 |
| `web/public/mujiang-favicon.svg`、`web/public/mujiang-logo.svg` | 幕匠图标和品牌标识。 |
| `docs/mujiang/开发规范.md`、`问题日志.md`、`ComfyUI工作流.md`、`T1-冲突预案.md`、`设计-M6-M9.md` | 幕匠自己的规范、问题和设计。 |

## 已移交插件 PR #11

路线 B 删除了旧内置工作流子系统，以及依赖它的本机 ComfyUI 链路。原件在 `.local/t1-removed-comfyui/`，不入库。

后端：

- `backend/internal/app/comfyui_director.go`
- `backend/internal/app/comfyui_director_test.go`
- `backend/internal/app/comfyui_local.go`
- `backend/internal/app/comfyui_local_test.go`
- `backend/internal/app/comfyui_omni.go`
- `backend/internal/app/comfyui_omni_test.go`
- `backend/internal/app/qwen_import_acceptance_test.go`
- `backend/internal/app/workflow_plugins.go`
- `backend/internal/app/workflow_provider.go`
- `backend/internal/plugins/local_workspace_test.go`
- `backend/internal/plugins/workflow.go`
- `backend/internal/provider/workflow/canvas_api.go`
- `backend/internal/provider/workflow/comfyui_config_test.go`
- `backend/internal/provider/workflow/types.go`

前端：

- `web/src/lib/canvas/canvas-workflow.ts`
- `web/src/lib/generation-workflow-execution.ts`
- `web/src/lib/plugins/builtin/workflows.ts`
- `web/src/lib/canvas/comfyui-model-option.ts`
- `web/src/lib/canvas/workflow-usage-slot.ts`
- `web/src/lib/comfyui-reference-slots.ts`
- `web/src/pages/settings/comfyui-settings-pane.tsx`
- `web/src/pages/settings/local-generation-defaults-pane.tsx`
- `web/test/comfyui-omni.test.ts`
- `web/test/comfyui-reference-slots.test.ts`
- `web/test/comfyui-upstream-integration.test.tsx`
- `web/test/workflow-usage-slot.test.ts`

设置 local-gen 分区移交 #11/plugin-web。用途槽位 store、字段绑定和参考槽由插件 PR 在 `web/src/mujiang/` 重做。

## 本机 ComfyUI 协议插件（路线 B）

| 上游文件 | 改动 |
| --- | --- |
| `backend/internal/plugins/runtime.go` | 第 6 行引入启动日志；第 122–125 行通过已安装插件的能力目录按修订号升级渠道配置。 |
| `backend/internal/plugins/bootstrap.go` | 源码工作台启动时发现同级 `plugins/mujiang-comfyui` 并登记模块。 |
| `backend/internal/plugins/persist.go` | 只为随源码加载的幕匠提供方绑定当前工作区的工作流读取函数。 |
| `backend/internal/protocol/module.go` | 允许模块持有按调用读取工作区选项的函数。 |
| `backend/internal/generation/module_provider.go` | 目录请求传工作流摘要，提交传所选定义，查询沿用任务号。 |

幕匠新增代码在 `plugins/mujiang-comfyui/`、`backend/internal/mujiang/comfyui/`、`backend/internal/plugins/mujiang_comfyui_test.go` 和 `scripts/mujiang/migrate-comfyui-nodes.py`。

渠道登记在 `backend/internal/workspace/mujiang_comfyui.go`，测试在同目录的 `mujiang_comfyui_test.go`。能力升级在 `backend/internal/plugins/mujiang_channel.go`。三档时长的任务提交与插件工作流验证在 `backend/internal/bootstrap/mujiang_video_test.go`。

图中成片音轨的能力判定在 `backend/internal/workspace/mujiang_audio.go`。任务提交测试使用 `backend/internal/bootstrap/testdata/mujiang-audio-client.ts` 从工作区配置构建新画布节点请求。

## ElevenLabs 角色配音

`backend/internal/plugins/bootstrap.go` 保留源码包发现、目录解析和启动登记钩子（#19）。`backend/internal/plugins/mujiang_elevenlabs.go` 负责登记初始关闭的音频渠道，配置版本冲突时重新读取并重试一次。恢复态配置跳过登记并记录日志，已登记渠道保留用户设置。
