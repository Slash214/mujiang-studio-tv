# 幕匠 ComfyUI 工作流清单

本文件整理当前幕匠工作区接入的 **12 个本机 ComfyUI 工作流** 的用途、开启字段、画布字段映射（`source`）与已知限制。

> **事实来源**：
> - 仓库内模板与代码：`fixtures/workflows/fasth3-omni-r2v-8step.json`、`backend/internal/app/comfyui_local.go`、`backend/internal/app/comfyui_director.go`、`backend/internal/app/comfyui_omni.go`、`backend/internal/provider/workflow/infer.go`、`backend/internal/provider/workflow/mapping.go`、`web/src/lib/canvas/comfyui-field-bindings.ts`、`web/src/lib/canvas/workflow-usage-slot.ts`、`web/src/lib/comfyui-reference-slots.ts`。
> - 本机运行配置快照：`<LOCAL_CONFIG_DIR>/fasth3-workflow-config.json`、`<LOCAL_CONFIG_DIR>/comfy-object-info.json` 与工作区模型配置接口 `GET /api/workspace/model-config`（不含密钥与本机路径）。

---

## 一、能力槽位与默认工作流映射

前端 `resolveWorkflowUsageSlot` / `pickComfyUIWorkflowForSlot`（`web/src/lib/canvas/workflow-usage-slot.ts`）按节点模式、操作类型与连线参考素材数量推断 `usageSlot`，并选取对应默认工作流：

| 槽位（`usageSlot`） | 中文标签 | 能力 | 当前默认 `workflowId` | 触发条件摘要 |
| --- | --- | --- | --- | --- |
| `image_t2i` | 文生图 | `image` | `Qwen2.1文生图_图生视频高清工作流合集` | 图片节点，无蒙版、无参考图 |
| `image_ref` | 参考图生图 | `image` | `Qwen2.1-图生图_编辑图` | 图片节点，`generationType=edit` 或有参考图 |
| `image_edit` | 图片编辑 | `image` | `Qwen2.1-图生图_编辑图` | 图片节点，带蒙版（`hasMask=true`） |
| `video_t2v` | 文生视频 | `video` | `T2V-文生视频` | 视频节点，无参考图/视频或显式 `t2v` |
| `video_i2v` | 图生视频 | `video` | `IV2-图生视频` | 视频节点，1 张参考图或显式 `i2v` |
| `video_fl2v` | 首尾帧生视频 | `video` | `FL2V-首尾帧生视频` | 视频节点，显式 `fl2v` / `first_last_frame` |
| `video_r2v` | 参考主体生视频 | `video` | `fasth3-omni-r2v-8step` | 视频节点，≥2 张参考图或显式 `r2v` |
| `video_v2v` | 视频转视频 | `video` | `V2V-视频转视频` | 视频节点，有参考视频无参考图或显式 `v2v` |
| `video_rv2v` | 参考改视频 | `video` | `RV2V-参考视频改视频` | 视频节点，同时有参考视频与参考图或显式 `rv2v` |

> 说明：在 `web/src/lib/canvas/canvas-generation-config.ts` 中，若节点已显式选定含 `MiniMaxH3ReferenceToVideo` 节点的工作流（即 `fasth3-omni-r2v-8step`），增减参考视频/音频不会触发自动切换到其他视频槽位默认工作流。

---

## 二、12 个 ComfyUI 工作流总表

### 2.1 图片工作流（4 个 · Qwen Image 2.1 系）

| # | `workflowId`（标题） | 槽位 / 默认 | 用途与主模型 | 开启的关键字段（时长 / 尺寸 / 参考 / 提示词 / 采样） | 字段映射（`source`） | 已知限制 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `Qwen2.1文生图_图生视频高清工作流合集` | `image_t2i`（默认） | Qwen 2.1 文生图（50 步；主采样接 `qwen_image_2.1_bf16`，另含旁支 `int8` UNETLoader） | **提示词**：`469.prompt`、`469.negative_prompt`；**尺寸**：`13.aspect_ratio`（默认 `16:9 (Widescreen)`）、`469.resolution=1024`（`13.megapixels=2` 未开）；**参考**：无；**采样**：`472.batch_size=1`、`474.steps=50`、`474.cfg=1`、`474.seed`（随机）、`sampler=euler`、`scheduler=simple` | `469.prompt <- prompt`（必填）；`13.aspect_ratio` 未设 `source`，依赖后端 `mapping.go` 对同名字段的非 `1:1` 兜底回填 | 1. 图中含未合流的双 UNET 节点且 `steps=50` 较慢；<br>2. `469.prompt` 留有约 1880 字历史示例文本；<br>3. `13.megapixels` 关闭，无法从画布调像素量；<br>4. `SaveImage` 前缀为默认 `ComfyUI`。 |
| 2 | `Qwen2.1-图生图_编辑图` | `image_edit`（同时为 `image_edit`、`image_ref` 默认） | Qwen 2.1 多图参考/编辑（INT8，40 步） | **提示词**：`478.prompt`、`478.negative_prompt`；**尺寸**：`479.aspect_ratio`、`479.megapixels=2`、`479.multiple=32`、`478.resolution=2048`、`485.switch=false`；**参考图**：6 个 `LoadImage`（`492/518/521/523/524/534`）；**采样**：`484.steps=40`、`484.cfg=1`、`484.seed`（随机）；共开 32 个字段（含大量内部模型/节点字段） | `478.prompt <- prompt`（必填）；`492.image <- referenceImage[0]`（必填）；`518/521/523/524/534.image <- referenceImage[1..5]` | 1. **6 个 `LoadImage` 均含历史示例文件名（非空字符串）**，前端 `prepareComfyUIReferenceSlots` 仅裁剪空字符串槽位，未传入的参考槽位仍会带着旧示例图进图；<br>2. 无蒙版（`mask`）输入，却绑定在 `image_edit` 默认槽位；<br>3. 含两个 `SaveImage`（`530` 与 `547`）及未清理的内部字段暴露。 |
| 3 | `qwen-image-2.1-official-t2i`（Qwen Image 2.1 官方 · 文生图） | `image_t2i` | 官方精简版 Qwen 2.1 文生图（INT8，25 步） | **提示词**：`459:452.prompt`；**尺寸**：`13.aspect_ratio`（8 种预设枚举）、`13.megapixels=2`（`0.1–4`，步长 `0.1`）；**参考**：无；**采样**：`459:458.seed`（随机）、`459:458.steps=25`（`1–100`）；仅开启 5 个干净业务字段 | `459:452.prompt <- prompt`（必填）；`13.aspect_ratio` 未显式设 `source`（走后端 `aspect_ratio` 兼容回填） | 1. 当前未设为 `image_t2i` 默认（默认仍指向 #1）；<br>2. `negative_prompt`、`batch_size` 关闭，固定单张出图；<br>3. `SaveImageAdvanced` 前缀 `Qwen_image_2.1`（未开）。 |
| 4 | `qwen-image-2.1-official-edit`（Qwen Image 2.1 官方 · 图片编辑） | `image_ref` | 官方精简版 Qwen 2.1 多图参考编辑（INT8，25 步，最多 10 图） | **提示词**：`474.prompt`（用 `<image1>`…`<image10>` 指代）；**尺寸**：`468.switch=false`（关=按第 1 张图尺寸；开=用 `456.width`/`456.height`，`256–4096` 步长 `32`）、`474.resolution=0`（`0–2048` 步长 `32`，`0` 为保持原图并对齐 32）；**参考图**：10 个空白 `LoadImage`（`101`–`110`）；**采样**：`458.seed`（随机）、`458.steps=25` | `474.prompt <- prompt`（必填）；`101.image <- referenceImage[0]`（必填）；`102..110.image <- referenceImage[1..9]` | 1. 当前未设为 `image_ref` 默认（默认仍指向 #2）；<br>2. 无蒙版重绘（`mask`）输入；<br>3. `456.width`/`456.height` 未设 `source`，需在工作流参数里先开启 `468.switch` 后手动改宽高；<br>4. 空白槽位由前端提交前自动裁剪，不可在 ComfyUI 中空图直接运行。 |

### 2.2 视频工作流（8 个 · MiniMax H3 Director 系 7 个 + FastH3 Omni 原生 1 个）

| # | `workflowId`（标题） | 槽位 / 默认 | 用途与主模型 | 开启的关键字段（时长 / 尺寸 / 参考 / 提示词 / 采样） | 字段映射（`source` 与注入方式） | 已知限制 |
| --- | --- | --- | --- | --- | --- | --- |
| 5 | `T2V-文生视频` | `video_t2v`（默认） | H3 Director 文生视频（`task_type=t2v`，FL2VA INT8 + Turbo v4 + 人物写实 LoRA + Refine `latent_upscale` 2.0 MP） | **提示词**：`12.global_prompt`；**时长**：未绑画布时长（仅静态暴露 `12.total_frames=496`、`12.frame_rate=24`，`timeline_data.totalFrames=362`）；**尺寸**：未绑画布尺寸（静态 `12.width=864`、`12.height=480`、`18.megapixels=2`）；**参考**：无；**采样**：`12.steps=8`、`12.cfg=1`、`12.seed`（随机）、`18.seed`（随机）、`20.steps=3`；共开 59 个字段（含大量内部字段） | `12.global_prompt <- prompt`（必填）；`comfyui_director.go` 同步写入 `timeline_data.global.prompt` 与 `segments[0].prompt` | 1. **未绑时长与尺寸 `source`**（同 M9 类问题），`timeline_data` 默认 362 帧（约 15s），与节点 `total_frames=496` 不一致；<br>2. 接了 `audio_vae`，默认带音轨；<br>3. 挂有 `h3-realism-people` LoRA（偏真人写实）；<br>4. `SaveVideo` 前缀写死 `video/MiniMaxH3_Director_t2v`。 |
| 6 | **`IV2-图生视频`** | `video_i2v`（默认） | H3 Director 图生视频（`task_type=i2v`，FL2VA INT8 + Turbo v4 + 人物写实 LoRA + Refine `latent_upscale` 2.0 MP） | **提示词**：`12.global_prompt`；**时长**：**未绑画布时长**（仅静态 `12.total_frames=496`、`timeline_data.totalFrames=124` @24fps）；**尺寸**：**未绑画布尺寸**（静态一采 `864×480` + Refine `18.megapixels=2`、`18.width=1088`、`18.height=720`、`18.aspect_ratio="跟随导演台"`）；**参考图**：不走 `LoadImage`，由后端注入 `timeline_data`；**采样**：一采 8 步、`cfg=1`、`seed` 随机；共开 59 个字段 | `12.global_prompt <- prompt`（必填）；首帧图由 `comfyui_director.go` 注入 `timeline_data.global.genImage` 与 `segments[0].genImage`（绕过 `LoadImage` 槽位校验） | **【重点 · M9】未开启时长与尺寸的画布动态映射**：画布设为 3 秒、720P 时不会生效，实际沿用内置 `totalFrames=124`（**5.17 秒**）和 Refine 2.0 MP（**1952×1088**），且因连了 `audio_vae` 固定带音轨（详见第三节）；<br>【M11】`7.filename_prefix` 写死为 `video/MiniMaxH3_Director_t2v`；<br>【其他】`12.total_frames=496` 与 `timeline_data.totalFrames=124` 冲突；默认挂人物写实 LoRA（强度 1.0）。 |
| 7 | `dragon-inn-shot01-i2v-no-realism`（龙骨客栈·镜头1准备·无人物写实LoRA） | `video_i2v` | 基于 `IV2-图生视频` 的非写实特化版（将节点 `26`/`27` 人物写实 LoRA 强度置 `0`） | 与 #6 基本相同，差异为：`12.total_frames=124`（与 `timeline_data` 一致）、`12.export_pre_face_refine=false`、人物写实 LoRA `strength_model=0`；共开 59 个字段 | 同 #6（`12.global_prompt <- prompt` + `timeline_data` 首帧注入） | 1. 同样存在 **M9（无时长/尺寸画布映射）** 与 **M11（输出前缀仍为 `_t2v`）**；<br>2. 仅作特定题材试验副本，未作为全局默认。 |
| 8 | `FL2V-首尾帧生视频` | `video_fl2v`（默认） | H3 Director 首尾帧生视频（`task_type=fl2v`，FL2VA INT8 + FL2V Turbo 4step/8step LoRA + Refine） | **提示词**：`12.global_prompt`；**时长/尺寸**：未绑画布映射（静态 `12.total_frames=124`、`864×480` + Refine `megapixels=2`、`18.skip_fl2v=false`）；**参考图**：走 `timeline_data` 注入；共开 59 个字段 | `12.global_prompt <- prompt`（必填）；`comfyui_director.go` 写入 `global.genImage`（图 1），并在 `segments[0]` 写 `startImage`（图 1）与 `endImage`（图 2） | 1. 同 M9/M11（无时长/尺寸映射、前缀写死 `_t2v`）；<br>2. **模板内 `timeline_data.segments` 为空数组 `[]`**，而 `injectH3DirectorTimeline` 只遍历已有 `segments` 写入 `startImage`/`endImage`，导致第 2 张尾帧图在空 `segments` 下不会被写入；<br>3. `18.skip_fl2v=false`，二采可能轻微拉偏首尾帧。 |
| 9 | `R2V-参考主体生视频` | `video_r2v` | H3 Director 参考主体生视频（`task_type=r2v`，Ref2VA + FL2VA + Turbo v4 + 人物写实 LoRA + Refine） | **提示词**：`12.global_prompt`（提示词用 `<Picture 1>` 等）；**时长/尺寸**：未绑画布映射（静态 `124` 帧、`864×480` + Refine `2.0 MP`）；**参考图/音频**：走 `timeline_data` 注入；共开 59 个字段 | `12.global_prompt <- prompt`（必填）；`comfyui_director.go` 将参考图写入 `global.refs` / `segments[*].refs`，音频写入 `global.refAudios` / `segments[*].refAudios` | 1. 同 M9/M11；<br>2. 当前 `video_r2v` 默认已切至 #12（FastH3 Omni），本工作流为旧 Director 备选；<br>3. `12.global_prompt` 含默认示例提示词。 |
| 10 | `V2V-视频转视频` | `video_v2v`（默认） | H3 Director 视频转视频（`task_type=v2v`，Ref2VA + FL2VA + FL2V Turbo LoRA + Refine） | **提示词**：`12.global_prompt`（`<Video 1>`）；**时长/尺寸**：未绑画布映射（静态 `124` 帧、`12.width=864`、`12.height=32` + Refine `2.0 MP`）；**参考视频**：走 `timeline_data` 注入；共开 59 个字段 | `12.global_prompt <- prompt`（必填）；`comfyui_director.go` 将第 1 段参考视频写入 `global.referenceVideo` 与 `timeline.video`，全部参考视频写入 `segments[*].refVideos` | 1. 同 M9/M11；<br>2. `12.height` 默认值为 `32`（需依赖源视频比例或手动修正）；<br>3. 无 `LoadVideo` 槽位校验，依赖 Director 内部时间轴读取。 |
| 11 | `RV2V-参考视频改视频` | `video_rv2v`（默认） | H3 Director 参考素材改视频（`task_type=rv2v`，Ref2VA + FL2VA + FL2V Turbo LoRA + Refine） | **提示词**：`12.global_prompt`（`<Video 1>` + `<Picture N>`）；**时长/尺寸**：未绑画布映射（静态 `124` 帧、`12.width=864`、`12.height=32` + Refine `2.0 MP`）；**参考图/视频/音频**：走 `timeline_data` 注入；共开 59 个字段 | `12.global_prompt <- prompt`（必填）；`comfyui_director.go` 写入 `global.refs`、`global.referenceVideo`、`timeline.video`、`global.refAudios` 及 `segments[*]` | 1. 同 M9/M11；<br>2. `12.height=32` 且 `timeline_data.segments` 为空数组 `[]`（`editMode=global`）；<br>3. 暴露 59 个含内部参数的字段。 |
| 12 | `fasth3-omni-r2v-8step`（FastH3 Omni · 多模态参考 · 8步） | `video_r2v`（默认） | 独立模板（`fixtures/workflows/fasth3-omni-r2v-8step.json`），FastH3 Omni INT8 8 步多模态参考生视频，无人物写实/Turbo LoRA | **提示词**：`136.prompt`（`<Picture 1>`/`<Video 1>`/`<Audio 1>`）；**时长**：`132.value`（`5–15` 秒，步长 `1`，默认 `5`，经 `131.ComfyMathExpression` 对齐 `17k+5` 帧）；**尺寸/画幅**：`115.aspect_ratio`（`16:9` / `9:16`）、`115.megapixels=0.8`（未绑 `vquality`）；**参考**：9 图（`200`–`208` `LoadImage`）+ 3 视频（`220`–`222` `VHS_LoadVideo` @24fps）+ 3 音频（`230`–`232` `LoadAudio`），全部可选；**采样**：`123.sampler_name=euler`、`124.scheduler=simple`、`124.steps=8`、`129.noise_seed`（随机）；共开 23 个字段 | **唯一完整绑定的视频工作流**：<br>`136.prompt <- prompt`（必填）<br>`115.aspect_ratio <- aspectRatio`<br>`132.value <- videoSeconds`<br>`200..208.image <- referenceImage[0..8]`<br>`220..222.video <- referenceVideo[0..2]`<br>`230..232.audio <- referenceAudio[0..2]` | 1. 引用上限：≤9 图、≤3 视频、≤3 音频、总数 ≤12，且至少 1 图或 1 视频（`comfyui_omni.go` 强校验）；<br>2. 时长下限 `5s`（不支持 3s），且受 H3 `17k+5` 帧网格约束（5s → 124 帧 ≈ 5.17s）；<br>3. `115.megapixels=0.8` 未绑 `vquality`，无法通过清晰度档位改分辨率；<br>4. `VHS_LoadVideo` 仅取 24fps 画面，不传视频原声（需提取为独立音频槽输入）；参考视频建议 2–15s，超长会被原生节点截取；<br>5. 空白槽位提交前自动裁剪，不可在 ComfyUI 中空素材直跑。 |

---

## 三、重点问题剖析：IV2 未开启时长和尺寸字段（M9）

在《既往》第 1 集实测中，画布视频节点选择 `IV2-图生视频` 并设置为 **3 秒、720P**，实际 5 条成片全部输出 **5.17 秒、1952×1088、带音轨**（见 `docs/mujiang/问题日志.md` M9）。根因涉及配置与后端代码两层：

1. **字段映射缺失（`fields` 未绑定动态 `source`）**
   - 查看 `IV2-图生视频` 的 73 个字段，仅有 `12.global_prompt` 设置了 `source: "prompt"`；
   - 虽然 `12.total_frames`、`12.width`、`12.height`、`18.width`、`18.height`、`18.megapixels`、`18.aspect_ratio` 均为 `enabled: true`，但 **`source` 全部为空**，既没有 `videoSeconds`，也没有 `vquality` / `aspectRatio` / `width` / `height`。
   - 前端 `workflowVideoCapabilityConfig`（`web/src/lib/model-capabilities.ts`）与后端 `resolveWorkflowFieldValue`（`backend/internal/provider/workflow/mapping.go`）只把画布上的 `seconds`、`vquality`、`size` 写入对应 `source` 的字段，因此画布参数被静默忽略。
2. **Director 节点的实际生效路径不受普通标量覆盖控制**
   - **时长（5.17s 来源）**：`MiniMaxH3Director` 的实际分段时长读自 `12.timeline_data` JSON 内的 `totalFrames: 124` 与 `segments[0]`（24 fps 下 `124 / 24 = 5.1667s ≈ 5.17s`，对齐 MiniMax `17k+5` 帧网格）。即使单独覆盖 `12.total_frames`（当前默认还残留 `496`），`comfyui_director.go` 的 `applyComfyUIDirectorCanvasInputs` 也只向 `timeline_data` 注入提示词和参考素材，**没有根据 `input.Config.VideoSeconds` 换算帧数并改写 `total_frames` 与 `timeline_data.totalFrames` / `segments`**。
   - **分辨率（1952×1088 来源）**：一采画布由 `12.width=864`、`12.height=480` 决定，下游接了 `18.MiniMaxH3DirectorRefine`（`mode=latent_upscale`、`megapixels=2`、`aspect_ratio="跟随导演台"`）。按 `comfy-object-info.json` 的节点定义，`MiniMaxH3DirectorRefine.aspect_ratio` 已废弃，二采始终按一采比例与 `megapixels` 计算输出尺寸并按 32 对齐——`864:480` 在 `2.0 MP` 下即放大至约 `1952×1088`。
   - **音轨**：`MiniMaxH3Director` 的 `audio_vae` 端口已连接节点 `4`（`minimax_h3_audio_vae_fp32.safetensors`），且无 `videoGenerateAudio` 开关映射，故固定生成音轨。
3. **同类波及范围**
   - 全部 **7 个 MiniMax H3 Director 工作流**（#5–#11）共用同一套字段结构与后端注入路径，均存在 M9（无时长/尺寸动态映射）与 M11（`7.SaveVideo.filename_prefix` 写死 `video/MiniMaxH3_Director_t2v`）。

---

## 四、后端执行与字段映射机制速查

### 4.1 自动绑定与裁剪链路

| 环节 | 位置 | 作用范围 | 行为摘要 |
| --- | --- | --- | --- |
| 前端字段补齐 | `web/src/lib/canvas/comfyui-field-bindings.ts` | 所有本机 ComfyUI 工作流 | 自动识别 `prompt`（优先 `MiniMaxH3Director.global_prompt` → `*TextEncode*.prompt`）、关闭 `CreateVideo`/`SaveVideo`/`SaveImage` 及 `timeline_data`/`task_type` 等噪点字段、开启 `seed`/`noise_seed` 随机；非 Director 工作流自动绑定 `LoadImage`，Omni 工作流额外绑定 `VHS_LoadVideo`、`LoadAudio` 并设为可选。 |
| Qwen 空图槽裁剪 | `web/src/lib/comfyui-reference-slots.ts` | `comfyui-local-image` | 提交前在副本上删除空字符串（`image === ""`）且超出本次参考图数量的 `LoadImage` 及 `TextEncodeQwenImage21.images.image_*` 连线；非空示例文件名不会被裁剪。 |
| Omni 多模态裁剪 | `backend/internal/app/comfyui_omni.go` | 含 `MiniMaxH3ReferenceToVideo` 的工作流 | 强校验 ≤9 图 / ≤3 视频 / ≤3 音频 / 总数 ≤12 且至少 1 图或 1 视频；删除未使用的空白加载节点及其 `ref_*` 连线；若空槽含非空示例文件或被非 `ref_*` 端口使用则直接报错。 |
| Director 时间轴注入 | `backend/internal/app/comfyui_director.go` | 含 `MiniMaxH3Director` 的工作流 | 绕过 `LoadImage`/`LoadVideo` 槽位校验；按 `task_type`（`t2v`/`i2v`/`fl2v`/`r2v`/`v2v`/`rv2v`）把上传后的 ComfyUI 文件名与 `prompt` 写入 `global_prompt` 和 `timeline_data` JSON。 |
| 原生执行与类型还原 | `backend/internal/app/comfyui_local.go` | 所有 `comfyui-local-*` | 通过 `/upload/image` 上传素材，经 `workflow.NodeInfo` 计算覆盖项并在 `applyComfyUILocalNodeOverrides` 按原 JSON 类型还原 `bool`/`number`（避免 `"false"` 变真值），再走 `/prompt` → `/history/:id` → `/view`。 |

### 4.2 支持的画布动态 `source`（`backend/internal/provider/workflow/mapping.go`）

| `source` 语义键 | 画布来源字段 | 转换与约束 |
| --- | --- | --- |
| `prompt` | 节点提示词 | 必填；未绑定时回退 `workflow.PromptFallback` |
| `aspectRatio` | 画布 `size` | 遇到 `ResolutionSelector.aspect_ratio` 自动匹配完整枚举标签（如 `"16:9 (Widescreen)"`） |
| `width` / `height` | 画布 `size`（图片）或 `size` + `vquality`（视频） | 自动拆像素宽高；`ImageResize+` 的 `width`/`height`/`multiple_of` 禁止覆盖 |
| `vquality` / `resolution` | 视频清晰度（`vquality`）或图片尺寸（`size`） | 若字段声明 `options`，不在枚举内则回退工作流默认值 |
| `videoSeconds` | 视频时长（`seconds`） | 去掉 `s`/`秒` 后按 `options` 或 `min/max/step` 校验 |
| `referenceImage` / `referenceVideo` / `referenceAudio` / `mask` | 画布上游连线素材 | 按 `imageOrder`（1 基）或 `sourceIndex`（0 基）映射为上传后的 ComfyUI 文件名 |
| `randomEnabled: true` | 无（服务端生成） | 自动生成随机整数种子（通常用于 `seed` / `noise_seed`） |
