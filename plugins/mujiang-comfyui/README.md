# 幕匠 ComfyUI

幕匠 ComfyUI 为幕匠 Studio TV 提供本地图片和视频生成。渠道 ID 与 `interfaceType` 均为 `mujiang-comfyui`，默认服务地址为 `http://127.0.0.1:8188`。

插件只读 `GET /object_info` 校验工作流用到的节点。实际生成使用 `POST /upload/image` 上传参考图、`POST /prompt` 提交任务，随后通过 `GET /history/<taskId>` 和 `GET /queue` 查询状态，并通过 `GET /view` 取回结果。

## 工作区设置

用 `GET /api/workspace/model-config` 读取当前配置及版本，向同一路径 PUT `{config,expectedRevision}`。更新时保留其他配置及 `config.comfyUI` 的 `baseUrl`、`enabled`、`workflows`、`defaultWorkflows`。每条工作流使用原有 `workflowId/title/capability/usageSlot/workflowJson/fields`。“本机生成”中启用的工作流会显示在对应的图片或视频模型目录。三个图片模型和全能 H3 · T8 使用插件随附的 API 图。IV2、T2V 与 FastH3 使用所选工作区的工作流图及字段映射。

| 模型 ID（原 workflowId） | 用途 |
| --- | --- |
| IV2-图生视频 | video_i2v |
| T2V-文生视频 | video_t2v |
| fasth3-omni-r2v-8step | video_r2v |
| 全能 H3 · T8 | video_i2v |
| h3-image-t2i | image_t2i · H3-Image 文生图 |
| h3-image-edit | image_edit · H3-Image 多图参考编辑 |
| moss-image-t2i-bbox | image_t2i · MOSS-Image 文生图 / BBox 海报 |

画布的 `metadata.model` 使用 `mujiang-comfyui::<workflowId>`。用途默认项保存在 `defaultWorkflows[usageSlot]`。映射字段保留 `nodeId`、`fieldName`、`enabled`、`source`、素材顺序和取值限制；节点单独设置的标量和随机开关仍放在 `metadata.providerOptions["mujiang-comfyui"].workflowParameters`。

### 全能 H3 的参考音频

按连线顺序接入 0–3 段音频，提示词以 `<Audio 1>`、`<Audio 2>`、`<Audio 3>` 引用。每段 2–15 秒，合计最多 15 秒。需要锁构图时，在节点指定镜头首帧。单首帧加配音使用 Director 的 r2v 音频条件并固定导出第 0 帧；单首帧无配音仍使用 i2v。

默认交付导演台生成的音轨。若在视频设置中勾选「用原配音替换音轨」，单镜头需指定首帧、开启声音并连接一段与成片等长的配音，原配音将同时参与采样和导出。以 24 fps 帧数换算片长，允许 1 毫秒的元数据舍入。替换条件不满足时会在上传前提示；关闭替换即可使用较短或多段参考音频生成原生音轨。多段导演台时间线将这些参考绑定到第一个分镜。

## 本地图片工作流

图片生成参数放在 `metadata.providerOptions["mujiang-comfyui"]` 中，图片画幅也可由平台的 `size` 传入。插件只从该任务指定的最终输出节点取图。

| 模型 | 输入与选项 |
| --- | --- |
| H3-Image 文生图 | 输入提示词，默认 2560×1440。支持 1440×2560 竖屏和 2688×1536 横屏 4MP。可用 `imageSize` 传精确尺寸，`seed` 固定随机种子。 |
| H3-Image 多图参考编辑 | 上传 1–6 张参考图，按上传顺序以 `<Picture 1>` 至 `<Picture 6>` 引用。第一张是编辑底图。尺寸与文生图相同。默认 `anchor_layout=false`，仅让视觉编码器读取参考图。设为 `true` 时还将参考图编码成 VAE latent，适合保留构图的局部修改。 |
| MOSS-Image 文生图 / BBox 海报 | 输入提示词，可加 `boxes` 指定角色、物体或文字的位置。默认横屏 1920×1088，`width`、`height` 可设为 16 的倍数，总像素不超过 1920×1088。可选 `seed`、`loraStrength`（0–1，默认 1）、`slg`（默认开启）。 |

两个 H3-Image 模型共用 `minimax_h3_image_pruned_int8_convrot.safetensors`、`qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors` 和 `minimax_h3_image_vae_fp16.safetensors`。提示词直接进入 Qwen3-VL，采样固定使用 Euler、Simple、6 步、CFG 1。编辑时切换的是 conditioning 节点的可选 VAE 输入，最终图像始终由 FP16 VAE 解码。

MOSS 的每个 BBox 使用像素坐标 `x`、`y`、`width`、`height`，需要完整落在画布内。填写 `kind`（`character`、`object` 或 `text`）和 `description`，文字框另填 `text`。例如，宽 1920、高 1088 的画布可放置 `{"kind":"text","description":"海报片名","text":"既往","x":180,"y":100,"width":720,"height":150}`。

## 视频时长、画幅和音轨

`GET /api/plugins/mujiang-comfyui/files/presets.json` 提供 `fps/durations/resolutions/workflows`。每个时长档返回整数 `frames` 和原始 `seconds = frames / 24`，界面显示秒数时保留两位。将选定帧数写入 `metadata.providerOptions["mujiang-comfyui"].frames`，节点 `vquality` 取 `720p` 或 `1080p`，`size` 取 `16:9` 或 `9:16`。

24 fps 的合法帧数从 124 到 362，每档递增 17。旧秒数支持小数，提交时向上归入合法档位，两端取最近的边界。3 秒得到 124 帧（5.17 秒），6 秒得到 158 帧（6.58 秒）。Director 同步运行时间线和当前模式的工作区；遇到多段时请在导演台编辑时长。FastH3 将精确的 `frames/24` 传给 PrimitiveFloat，原算式以秒乘 24 后对齐，整数输出连接到参考视频节点的 length。显式关闭声音时移除 CreateVideo 的 audio 输入。

| 横屏档位 | MP | Director 一采 / 二采 | FastH3 生成尺寸 | 保存尺寸 |
| --- | --- | --- | --- | --- |
| 720p | 0.87890625 | 1280×704 / 1280×704 | 1280×704 | 1280×720 |
| 1080p | 1.9775390625 | 1920×1088 / 1920×1088 | 1920×1088 | 1920×1080 |

竖屏交换表中的宽高。MP 按目标像素面积除以 1024² 计算，H3 内部尺寸按 32 像素网格取最近值，正好半格时取偶数。保存前，插件在选定的 `SaveVideo → CreateVideo.images` 链路插入内置 `ImageScale`，用 Lanczos 等比缩放和居中裁切得到标准像素。该步骤保留帧率和所选音轨。缺少节点、保存链路无法识别或有多个保存目标时，提交返回错误。三个真实工作流的横竖屏尺寸均已通过占位 dry-run 核对。

## 离线迁移演练

在独立的工作区数据副本 `.local/migration-rehearsal-<日期>` 内运行：

```sh
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --dry-run
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --apply
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --rollback
```

在含有旧迁移回滚记录的副本上，先用 `--rollback` 撤销旧迁移，再预演新版。脚本使用工作区已有的密钥机制与配置修订号，登记启用的 MVP 工作流，并把当前画布节点指向对应渠道。历史快照保留原版本。应用或回滚遇到版本冲突时会停止。运行脚本需要 Python、Go 和项目的 CGO 工具链。

新工作区首次保存启用的 ComfyUI 配置和受支持的工作流时，宿主会创建 `mujiang-comfyui` 渠道。重新读取模型配置即可看到 `models` 和 `modelProfiles` 中的对应项。每项均声明视频能力、插件协议和免密认证。

### 修复浏览器缓存图片绑定

使用包含完整 `resources` 目录和数据库的离线副本。从仓库根目录预演，记录报告里的 `planId`，再将它传给 apply。图片脚本还需要 Pillow。

`--workspace` 可以指向仓库 `.local` 下任意层级的副本，例如 `.local/demo-workbench-20261129`。脚本拒绝正式工作区 `.local/project-workbench-debug`、默认数据目录及它们的子目录。

```sh
python scripts/mujiang/rebind-local-images.py dry-run --workspace .local/migration-rehearsal-demo
python scripts/mujiang/rebind-local-images.py apply --workspace .local/migration-rehearsal-demo --plan-id <planId>
python scripts/mujiang/rebind-local-images.py rollback --workspace .local/migration-rehearsal-demo
```

报告逐个列出已匹配、候选不唯一和找不到文件的图片节点。缺少浏览器原图的 SHA-256 时，查看每项的 `evidence` 了解匹配依据。回滚按变更的相反顺序执行。例如，先迁移渠道再修图时，先回滚图片绑定，再回滚渠道和节点。

给 dry-run 和 apply 都传入 `--comfy-view`，可追溯已生成视频的首帧。脚本只读本机 8188 的 `GET /history/<prompt_id>`，沿保存视频的执行图定位首帧用途的 `LoadImage` 或 H3 Director 单段时间线中的 `genImage/startImage`，再通过 `GET /view?type=input&filename=…` 取回原图、核对 SHA-256。可访问 ComfyUI 文件系统时，也支持 `--comfy-input <input目录>`。

关联依据为同一工作区和画布的成功视频任务、视频节点的首帧连线与引用键，或历史首帧文件名中完整匹配的图片节点 ID。多个候选均属于同一所有者、处于就绪状态且实际文件内容完全相同时，选最早创建的资源，时间相同按资源 ID 排序，并在报告中标记同内容重复记录。其余歧义保留原绑定。回滚只操作演练副本。

若可取得个人素材、同名原图或浏览器缓存，可在预演与执行时组合以下选项，按表中顺序为每个节点查找原图。已经匹配的节点跳过后续来源。

| 选项 | 匹配依据 |
| --- | --- |
| `--asset-library` | 节点标题匹配个人资产名或文件名，并核对归属、资源状态、文件大小、MIME、宽高和已有摘要。成功时复用资源 ID。 |
| `--source-dir <原图目录>` | 递归查找同名图片，支持节点标题带或不带扩展名。唯一匹配且原图元数据一致时计算 SHA-256，复用或登记资源。 |
| `--idb-snapshot <快照目录>` | 在 `infinite-canvas/image_files` 中按节点完整的 `storageKey` 读取当前 Blob，再核对实际文件头、字节数、尺寸和摘要。 |

快照必须位于仓库 `.local` 下，并与演练工作区分开。从浏览器配置中仅复制目标来源的 `http_localhost_13000.indexeddb.leveldb` 和 `http_localhost_13000.indexeddb.blob` 到 `<快照>/<浏览器或配置名称>/IndexedDB/`，保留内部层级。脚本离线读取副本，报告列出各来源尝试和匹配的数量。执行时使用同一组来源和预演返回的 `planId`；回滚只需指定演练工作区。


### 全能 H3 · T8

在本机生成设置启用「全能 H3 · T8」后，可作为默认视频模型，或者在分镜上选择。第一张图作为首帧，后续最多八张图作为角色参考。单张使用导演台 I2V，多张使用 R2V，将首帧构图作为第一张参考，并在成片中固定首帧。按 24 fps 生成，帧数可选 124 至 362，间隔 17 帧。

快速档在 864×480 生成，直出档在 1280×736 生成，默认二采档由 864×480 经 H3 latent 放大并重采样。竖屏交换宽高。最终交付统一中心裁切至 1280×720 或 720×1280。关闭声音后，成片仅包含视频流。

提交前插件会从当前 ComfyUI 的 `/object_info` 核对所选档位所需节点，包括 AIMixer/ComfyUI_MiniMaxH3_Director 的导演台，以及二采档使用的 refine 节点。模型文件和自定义节点须安装在运行 ComfyUI 的机器。内置 API 图随插件分发，原始编辑器的其他工作区和示例媒体已清除。
