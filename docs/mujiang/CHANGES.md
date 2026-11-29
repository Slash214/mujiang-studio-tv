# 幕匠改动登记

T1 同步上游 `54cd1c77`（路线 B）之后的登记。和上游一致的文件已从上游改动表去掉，包括两份 README、`docs/content/docs/backend/local-development.mdx`，以及路线 B 下不再分叉的 ComfyUI / 工作流文件。行号以 PR #12 的清单为准。

## 上游文件改动

| 文件 | 位置 | 改动 |
| --- | --- | --- |
| `.github/workflows/publish-images.yml` | 25 | fork 不发布镜像。 |
| `backend/cmd/desktop/app.go` | 176 | 桌面端打开幕匠仓库。 |
| `backend/cmd/server/main.go` | 33、69 | 本机开发会话（13000/18080）读取启动配置，并向代理交接临时凭据。 |
| `web/index.html` | 7、25 | 幕匠标题、描述、图标和启动画面；同时保留上游的 `<base>` 与 `globals.css` 链接。 |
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
| `web/src/mujiang/storyboard/video-defaults.ts`、`video-defaults.test.ts` | PR #10 的分镜默认值。路线 B 下 `defaultComfyUIVideoOption` 先返回空串，测试保持 skip。 |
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
