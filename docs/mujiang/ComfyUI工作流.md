# 幕匠 ComfyUI 工作流与路线 B 接入说明

本文件说明幕匠工作台按**路线 B**（ComfyUI 迁为上游协议插件 `mujiang-comfyui`）接入本机 ComfyUI 的架构、MVP 工作流、M9 时长与分辨率档位、分镜批量路由、离线迁移/修复脚本用法，以及历史工作流对照。

> **事实来源**：
> - 协议插件与预设：`plugins/mujiang-comfyui/package.json`、`plugins/mujiang-comfyui/presets.json`、`plugins/mujiang-comfyui/provider.mjs`、`plugins/mujiang-comfyui/lib/presets.mjs`、`plugins/mujiang-comfyui/lib/director.mjs`、`plugins/mujiang-comfyui/lib/saved.mjs`、`plugins/mujiang-comfyui/lib/workflow.mjs`、`plugins/mujiang-comfyui/README.md`。
> - 后端宿主与自动登记：`backend/internal/plugins/bootstrap.go`、`backend/internal/plugins/persist.go`、`backend/internal/protocol/module.go`、`backend/internal/generation/module_provider.go`、`backend/internal/workspace/provider_config.go`、`backend/internal/workspace/mujiang_comfyui.go`、`backend/internal/mujiang/comfyui/`。
> - 前端设置页与分镜路由：`web/src/mujiang/comfyui/`、`web/src/mujiang/storyboard/video-defaults.ts`、`web/src/pages/settings/index.tsx`、`web/src/pages/canvas/use-canvas-storyboard.ts`、`web/src/components/canvas/canvas-node-prompt-panel-controls.tsx`、`web/src/lib/canvas/canvas-generation-config.ts`。
> - 离线运维脚本：`scripts/mujiang/migrate-comfyui-nodes.py`、`scripts/mujiang/rebind-local-images.py`、`scripts/mujiang/smoke-jiwang.mjs`。
> - 历史工作流模板与设计：`fixtures/workflows/fasth3-omni-r2v-8step.json`、`docs/mujiang/设计-M6-M9.md`、`docs/mujiang/CHANGES.md`。

---

## 一、路线 B 协议插件接入架构

上游移除内置工作流执行器后，幕匠将本机 ComfyUI 迁为独立协议插件 **`mujiang-comfyui`**（位于 `plugins/mujiang-comfyui/`）：

1. **源码工作台自动加载**：本地后端启动时，宿主在 `backend/internal/plugins/bootstrap.go` 自动发现同级目录 `plugins/mujiang-comfyui` 并登记模块；`backend/internal/plugins/persist.go` 为其绑定当前工作区的工作流读取函数。
2. **渠道自动幂等登记**：
   - 渠道 ID 与 `interfaceType` 均为 **`mujiang-comfyui`**，免密认证（`auth.type = "none"`），默认服务地址 `http://127.0.0.1:8188`。
   - 插件清单声明能力 `capabilities: ["video"]` 与作用域 `scopes: ["user.custom-channel", "canvas", "creation", "agent"]`，因此画布模型选择器、设置页与 Agent 的 `model.catalog` / 生成单提议统一可见（对应 M6 路线 B 解法）。
   - 通过 `PUT /api/workspace/model-config`（提交 `{ config, expectedRevision }`）保存启用的 `config.comfyUI`（`enabled: true`、`baseUrl` 非空且含受支持的 MVP 工作流）时，宿主（`provisionMujiangComfyUIChannel`）会**自动幂等创建或增量刷新** `mujiang-comfyui` 渠道的 `baseUrl`、`models` 与 `modelProfiles`（每项声明 `capability: "video"`、`protocol: "mujiang-comfyui"`、`authType: "none"`），且不会覆盖人工修改或复活已撤销的渠道。重新读取 `GET /api/workspace/model-config` 即可使用。
3. **工作区配置与画布模型名约定**：
   - 工作区仍沿用 `config.comfyUI.{enabled, baseUrl, workflows, defaultWorkflows}`，每条工作流含 `workflowId`、`title`、`capability`、`usageSlot`、`workflowJson`、`fields`；各槽位默认工作流保存在 `defaultWorkflows[usageSlot]`。
   - 模型目录中的原始模型 ID 为 `<workflowId>`；画布节点 `metadata.model` 统一写为 **`mujiang-comfyui::<workflowId>`**（`workflowProvider` 为 `"model"`，不再使用旧的 `workflowProvider = "comfyui"` / `comfyUIWorkflowId`）。
   - 节点级帧数与标量覆盖保存在 `metadata.providerOptions["mujiang-comfyui"]` 下（`frames` 与 `workflowParameters`）。
4. **与本机 ComfyUI（8188）交互接口**：
   - 只读 `GET /object_info` 校验工作流节点与内置 `ImageScale` 节点存在性；
   - 实际生成通过 `POST /upload/image` 上传素材至 `input/beeftv/`、`POST /prompt` 提交图、`GET /history/<taskId>` 与 `GET /queue` 查询进度、`GET /view` 取回产物。

---

## 二、MVP 三个视频工作流与用途槽

路线 B 当前 MVP 白名单包含 **3 个本地 H3 视频工作流**。只有在这份白名单内且已在工作区配置的工作流才会出现在模型目录中并允许提交：

| `workflowId`（原始模型 ID） | 画布模型名 | 用途槽（`usageSlot`） | 节点结构与输入注入方式 | 主要限制 |
| --- | --- | --- | --- | --- |
| `IV2-图生视频` | `mujiang-comfyui::IV2-图生视频` | `video_i2v`（图生视频） | `MiniMaxH3Director`（一采）→ `MiniMaxH3DirectorRefine`（二采）→ `ImageScale` → `CreateVideo` → `SaveVideo`；提示词与首帧由 `lib/director.mjs` 写入 `global_prompt` 与 `timeline_data`（`global.genImage`、`segments[0].genImage`） | 仅支持单段时间轴；遇到多段（顶层 `timeline.segments` 或活动 `batchWorkspaces.i2v.segments` 长度 > 1）提交前拒绝并提示「多段请在导演台里编辑」。 |
| `T2V-文生视频` | `mujiang-comfyui::T2V-文生视频` | `video_t2v`（文生视频） | 同上（Director `task_type=t2v`）；提示词写入 `global_prompt`、`timeline_data.global.prompt` 与 `segments[0].prompt` | 同上，仅支持单段时间轴；多段拒绝提交。 |
| `fasth3-omni-r2v-8step` | `mujiang-comfyui::fasth3-omni-r2v-8step` | `video_r2v`（参考主体生视频） | 独立模板 `fixtures/workflows/fasth3-omni-r2v-8step.json`（`MiniMaxH3ReferenceToVideo`，INT8 8 步）；通过 `PrimitiveFloat` + `ComfyMathExpression` 驱动帧数、`ResolutionSelector` 驱动尺寸，外接 `ImageScale` 精确保存 | 强校验：≤9 图、≤3 视频、≤3 音频、总数 ≤12，且**至少 1 图或 1 视频**；空白参考槽位在提交前自动裁剪；`VHS_LoadVideo` 仅取 24fps 画面，不传视频原声。 |

> **说明**：前端设置页「本机生成」支持导入 ComfyUI API Format 工作流、指定各用途槽默认工作流，并在选择默认视频模型时通过同一次 `PUT /api/workspace/model-config`（带 `expectedRevision`）一起保存 `config.videoModel` 与 `config.comfyUI`。

---

## 三、M9 时长档位、分辨率与 `presets.json`

历史问题 M9（画布设 3 秒 720P 却产出 5.17 秒 `1952×1088` 且无法关音轨）已由 `mujiang-comfyui` 插件在提交前按图结构统一改写并闭环修复。

### 3.1 档位清单接口（`presets.json`）

- **接口地址**：`GET /api/plugins/mujiang-comfyui/files/presets.json`（对应源文件 `plugins/mujiang-comfyui/presets.json`）
- **返回结构**：`fps`、`durations[{ frames, seconds }]`、`resolutions[{ id, width, height }]`、`workflows[{ id, usageSlot }]`。
- 前端视频节点与设置页均从该接口读取档位。节点选档时合并写入 `metadata.providerOptions["mujiang-comfyui"].frames` 与 `metadata.seconds`（保留完整精确秒数，界面显示保留两位小数），并保留同一命名空间下的其他字段和其他插件选项。

### 3.2 时长档位（24fps · `17k+5` · 124–362 帧）

MiniMax H3 在 **24 fps** 下要求帧数落在 **`17k + 5`** 网格上，训练与合法范围为 **`124`–`362` 帧**（每档递增 17 帧，共 15 档，对应 **`5.17`–`15.08` 秒**）：

- **向上取档与边界钳制**：
  - 节点显式指定 `providerOptions["mujiang-comfyui"].frames` 时，必须命中 15 个合法帧数档之一；
  - 传入旧秒数（支持小数，如分镜行秒数或 `videoSeconds`）时，按 `24 fps` **向上归入**最近的 `17k + 5` 合法档位，低于下限归入 `124` 帧，超过上限归入 `362` 帧：
    - `3` 秒（及任意 `≤ 5.167` 秒）→ **`124` 帧** → **`5.167` 秒**（界面显示 `5.17` 秒）
    - `5.5` 秒 → **`141` 帧** → **`5.875` 秒**（界面显示 `5.88` 秒）
    - `6` 秒 → **`158` 帧** → **`6.583` 秒**（界面显示 `6.58` 秒）
    - `10` 秒 → **`243` 帧** → **`10.125` 秒**（界面显示 `10.13` 秒）
    - `15` / `20` 秒 → **`362` 帧** → **`15.083` 秒**（界面显示 `15.08` 秒）

完整 15 档对照表（`fps = 24`）：

| 档位序号 | 帧数（`frames`） | 精确秒数（`frames / 24`） | 界面显示（两位小数） |
| --- | ---: | ---: | ---: |
| 1（最短档） | 124 | 5.167 | 5.17 秒 |
| 2 | 141 | 5.875 | 5.88 秒 |
| 3 | 158 | 6.583 | 6.58 秒 |
| 4 | 175 | 7.292 | 7.29 秒 |
| 5 | 192 | 8.000 | 8.00 秒 |
| 6 | 209 | 8.708 | 8.71 秒 |
| 7 | 226 | 9.417 | 9.42 秒 |
| 8 | 243 | 10.125 | 10.13 秒 |
| 9 | 260 | 10.833 | 10.83 秒 |
| 10 | 277 | 11.542 | 11.54 秒 |
| 11 | 294 | 12.250 | 12.25 秒 |
| 12 | 311 | 12.958 | 12.96 秒 |
| 13 | 328 | 13.667 | 13.67 秒 |
| 14 | 345 | 14.375 | 14.38 秒 |
| 15（最长档） | 362 | 15.083 | 15.08 秒 |

- **图内写入方式**：
  - **Director（IV2 / T2V）**：同步写入 `MiniMaxH3Director.total_frames`、`frame_rate=24`、`timeline_data.totalFrames`、`durationSec`、`gen.defaultFrameCount`，以及运行时间线 `segments[0]` 和当前模式 `batchWorkspaces[mode].segments[0]` 的 `frameCount`、`length`、`_videoFrameCount`、`durationSec`、`frameRate`。
  - **FastH3 Omni（R2V）**：将精确 `frames / 24` 写入连接至 `ComfyMathExpression` 的 `PrimitiveFloat.value`，由模板原算式对齐后驱动 `MiniMaxH3ReferenceToVideo.length`。
- **音轨开关**：节点显式关闭音频（`generateAudio === false`）时，插件移除 `CreateVideo` 的 `audio` 输入；否则保留原音轨连接。

### 3.3 分辨率与画幅（精确成片尺寸）

节点清晰度 `vquality` 取 `720p` 或 `1080p`，画幅 `size` 取 `16:9`（横屏）或 `9:16`（竖屏）：

| 设置档位 | 节点 `megapixels`（`宽×高 / 1024²`） | H3 内部推算尺寸（32 对齐、半格取偶） | 保存入口精确成片尺寸 |
| --- | ---: | --- | --- |
| `720p` 横屏（`16:9`） | `0.87890625` | `1280×704` | **`1280×720`** |
| `720p` 竖屏（`9:16`） | `0.87890625` | `704×1280` | **`720×1280`** |
| `1080p` 横屏（`16:9`） | `1.9775390625` | `1920×1088` | **`1920×1080`** |
| `1080p` 竖屏（`9:16`） | `1.9775390625` | `1088×1920` | **`1080×1920`** |

- **两步出片机制**：
  1. **内部生成尺寸**：Director 同步设置一采 `width/height` 与二采 `MiniMaxH3DirectorRefine.megapixels`；FastH3 Omni 同步设置 `ResolutionSelector` 的 `aspect_ratio`（`16:9 (Widescreen)` / `9:16 (Portrait Widescreen)`）与 `megapixels`。因 H3 内部按 32 像素网格就近对齐（正好半格取偶，如 `720 / 32 = 22.5 → 22 → 704`、`1080 / 32 = 33.75 → 34 → 1088`），720p 内部尺寸为 `1280×704`，1080p 内部尺寸为 `1920×1088`，竖屏交换宽高。
  2. **精确保存缩放**：提交前插件在选定的 `SaveVideo → CreateVideo.images` 链路前插入 ComfyUI 内置 **`ImageScale`** 节点（标题「幕匠成片尺寸」，参数 `upscale_method = "lanczos"`、`crop = "center"`），将画面缩放到精确目标像素（`1280×720` / `1920×1080` 及对应竖屏）。该节点只处理图像，保留原帧率和音轨连接，重复应用不会堆叠节点；若本机 ComfyUI 缺少 `ImageScale`、保存链路无法识别或存在多个保存目标，提交直接报错。

---

## 四、分镜批量路由（对应 M7 / M8）

分镜表的关键帧批量入口与普通批量「生成视频」入口共用同一套逐行解析、费用预估与入队流程（`web/src/mujiang/storyboard/video-defaults.ts`、`web/src/pages/canvas/use-canvas-storyboard.ts`、`web/src/lib/canvas/canvas-generation-config.ts`）：

| 节点与分镜行状态 | 提交时使用的模型 | 首帧与操作语义 |
| --- | --- | --- |
| **节点已显式选定可用视频模型** | 保留显式选择；但若该节点为**已绑定首帧的幕匠 T2V 节点**（`mujiang-comfyui::T2V-文生视频`），按 **`IV2-图生视频`** 提交 | 优先保留节点已有首帧，再取分镜行绑定的首帧；有首帧时走图生视频（`image_to_video`） |
| **节点未选模型，且有首帧** | 优先取本机启用的 `video_i2v` 默认工作流（**`IV2-图生视频`**） | 保留首帧绑定并走图生视频；若行已绑定首帧槽但尚无可用图片，提示先准备首帧 |
| **节点未选模型，且无首帧** | 取工作区默认视频模型；若工作区默认本身是 IV2 且无首帧，则改用 **`T2V-文生视频`** | 新建节点走文生视频（`text_to_video`） |

补充约束：
- **绝不退回文本模型**：工作区默认视频模型为空时不会回退到通用文本模型 `config.model`；解析不到可用视频模型时阻止入队并提示配置。
- **不污染节点显式选择**：自动解析出的默认模型仅在费用预估、入队预检与任务执行时生效，不写回节点 `metadata.model`；先建视频节点再绑定首帧时，后续预检和执行会自动切到 IV2。
- **分镜行秒数同步**：分镜行绑定或修改时长时，同步更新未手动改过的视频节点秒数；用户已手动修改过的节点秒数保留不被覆盖。

---

## 五、离线迁移与图片回绑脚本用法

按《幕匠开发规范》第 4 节要求，两类离线运维脚本均具备 **`dry-run` → `apply` → `rollback`** 完整闭环。**严禁直接在正式数据目录试跑**：必须先复制出位于仓库 `.local/` 下的独立离线副本演练并核对报告，在正式数据执行前需整目录备份、记录备份路径与大小，并确认没有出片任务运行。

> **多脚本回滚顺序**：若依次执行了渠道/节点迁移与图片回绑，回滚须按**相反顺序**执行——先回滚图片回绑，再回滚渠道与画布节点迁移。

### 5.1 渠道与画布节点迁移（`scripts/mujiang/migrate-comfyui-nodes.py`）

用于将旧版画布节点的 `workflowProvider="comfyui"` / `comfyUIWorkflowId` 迁移为路线 B 的 `workflowProvider="model"` / `model="mujiang-comfyui::<workflowId>"`（同时把节点 `workflowParameters` 迁入 `providerOptions["mujiang-comfyui"].workflowParameters`），并复用工作区已有密钥机制与配置修订号，自动登记 `mujiang-comfyui` 渠道及启用的 MVP 视频模型。非 MVP 工作流节点与历史快照保持原样。

- **运行环境**：Python 3、Go 与 CGO 工具链。
- **副本目录约束**：必须放在 `.local/migration-rehearsal-<日期>` 目录下，且数据库及相关文件为独立副本（不能为软链或硬链）。
- **计划校验**：`--dry-run` 会在副本内生成 `mujiang-comfyui-plan.json` 摘要；`--apply` 时重新校验副本状态与计划一致，若副本在预演后发生变化或修订号冲突则直接停止。
- **若副本残留旧版回滚文件（`mujiang-comfyui-originals.json`）**：先运行 `--rollback` 撤销旧迁移，再重新预演新版。

```bash
# 1. 在独立副本中预演，确认扫描画布数、变更节点数与渠道变更数
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-YYYYMMDD --dry-run

# 2. 核对预演结果后应用（会校验与 dry-run 计划一致）
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-YYYYMMDD --apply

# 3. 如需撤销，按原修订号与原文回滚画布和渠道
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-YYYYMMDD --rollback
```

### 5.2 浏览器缓存图片回绑（`scripts/mujiang/rebind-local-images.py` · 对应 M13）

用于修复仅保存在浏览器 IndexedDB、后端缺少资源记录的画布图片节点（将 `storageKey` / `content` 回绑或登记为后端 `resource:<id>` / `/api/resources/<id>/file`），确保跨浏览器或跨 origin 打开画布时图片完整显示。

- **运行环境**：Python 3、Pillow（`PIL`）、Go 与 CGO 工具链；离线副本需包含完整的 `resources/` 目录与 `open_ai_canvas.db`。
- **副本目录约束**：`--workspace` 指向 `.local/` 下任意独立子目录（如 `.local/migration-rehearsal-demo`）。脚本默认拒绝 `.local` 本身、正式开发目录 `.local/project-workbench-debug`、桌面默认数据目录（`%LOCALAPPDATA%` 下）及其子目录；仅当显式同时传入 `--production-target` 与 `--workspace` 且两者一致指向登记的正式工作区绝对路径时才放行正式执行。
- **基本闭环（`dry-run` → 记录 `planId` → `--plan-id` `apply` → `rollback`）**：

```bash
# 1. 离线副本预演，记录输出 JSON 中的 planId，并逐项核对匹配与 evidence
python scripts/mujiang/rebind-local-images.py dry-run \
  --workspace .local/migration-rehearsal-YYYYMMDD

# 2. 使用预演返回的 planId 执行回绑（planId 过期或工作区变化会拒绝）
python scripts/mujiang/rebind-local-images.py apply \
  --workspace .local/migration-rehearsal-YYYYMMDD \
  --plan-id <planId>

# 3. 如需撤销（仅需指定工作区，撤销画布修改及本次新增的资源记录和副本文件）
python scripts/mujiang/rebind-local-images.py rollback \
  --workspace .local/migration-rehearsal-YYYYMMDD
```

- **可选原图追溯来源**（两组来源互斥：`dry-run` 与 `apply` 必须传入完全一致的来源参数）：
  1. **ComfyUI 历史首帧追溯**（只读 8188 或只读 input 目录，不修改外部文件）：
     - `--comfy-view`：只读调用本机 8188 `GET /history/<prompt_id>` 定位保存视频的首帧输入，再通过 `GET /view?type=input&filename=...` 取回字节并核对 SHA-256；
     - `--comfy-input <input目录>`：直接从本机 ComfyUI `input` 目录只读核对。
  2. **多来源组合恢复**（可单用或组合，按以下顺序逐节点匹配，已匹配节点跳过后续来源）：
     - `--asset-library`：按节点标题匹配个人资产库，核对归属、状态、字节数、MIME、宽高与摘要，成功时复用已有资源 ID；
     - `--source-dir <原图目录>`：递归匹配同名原图（支持带或不带扩展名），唯一匹配且元数据一致时计算 SHA-256 并复用或登记资源；
     - `--idb-snapshot <快照目录>`：从位于 `.local/` 下且与演练工作区隔离的离线浏览器快照读取 `http_localhost_13000.indexeddb.leveldb` / `.blob`（`infinite-canvas/image_files` 中按完整 `storageKey` 精确读取 Blob 并核验文件头、字节数、尺寸和 SHA-256）。

---

## 六、非 MVP / 历史工作流参考

原工作区中其余 9 个工作流（4 个 Qwen Image 2.1 生图/编图工作流，以及 5 个其他 H3 Director 变体工作流）当前**不在**路线 B `mujiang-comfyui` MVP 白名单内；迁移脚本会原样保留引用这些工作流的旧画布节点，待后续按需分批接入插件：

| 类别 | `workflowId` | 原用途槽 | 现状说明 |
| --- | --- | --- | --- |
| 图片（Qwen 2.1） | `Qwen2.1文生图_图生视频高清工作流合集`、`qwen-image-2.1-official-t2i` | `image_t2i` | 非 MVP，暂不出现在 `mujiang-comfyui` 视频插件目录中 |
| 图片（Qwen 2.1） | `Qwen2.1-图生图_编辑图`、`qwen-image-2.1-official-edit` | `image_ref` / `image_edit` | 同上；其中旧版 6 槽编图含历史示例文件名，待后续图片插件化时清理 |
| 视频（H3 Director） | `dragon-inn-shot01-i2v-no-realism` | `video_i2v` | 特定题材无人物写实 LoRA 试验版，非 MVP |
| 视频（H3 Director） | `FL2V-首尾帧生视频` | `video_fl2v` | 首尾帧变体，非 MVP |
| 视频（H3 Director） | `R2V-参考主体生视频` | `video_r2v` | 旧 Director 参考版（`video_r2v` 已由 `fasth3-omni-r2v-8step` 承接） |
| 视频（H3 Director） | `V2V-视频转视频`、`RV2V-参考视频改视频` | `video_v2v` / `video_rv2v` | 视频转视频 / 参考改视频变体，非 MVP |
