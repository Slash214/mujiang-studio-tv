# 幕匠 ComfyUI

幕匠 ComfyUI 将三个本地 H3 视频工作流接入 BeefTV。渠道 ID 与 `interfaceType` 均为 `mujiang-comfyui`，默认服务地址为 `http://127.0.0.1:8188`。

插件只读 `GET /object_info` 校验工作流用到的节点。实际生成使用 `POST /upload/image` 上传参考图、`POST /prompt` 提交任务，随后通过 `GET /history/<taskId>` 和 `GET /queue` 查询状态，并通过 `GET /view` 取回结果。

## 工作区设置

用 `GET /api/workspace/model-config` 读取当前配置及版本，向同一路径 PUT `{config,expectedRevision}`。更新时保留其他配置及 `config.comfyUI` 的 `baseUrl`、`enabled`、`workflows`、`defaultWorkflows`。每条工作流使用原有 `workflowId/title/capability/usageSlot/workflowJson/fields`。目录仅列出下表中已配置的 ID，提交使用该 ID 对应的工作区图。目录为空时需先配置工作流。

| 模型 ID（原 workflowId） | 用途 |
| --- | --- |
| IV2-图生视频 | video_i2v |
| T2V-文生视频 | video_t2v |
| fasth3-omni-r2v-8step | video_r2v |

画布的 `metadata.model` 使用 `mujiang-comfyui::<workflowId>`。用途默认项保存在 `defaultWorkflows[usageSlot]`。映射字段保留 `nodeId`、`fieldName`、`enabled`、`source`、素材顺序和取值限制；节点单独设置的标量和随机开关仍放在 `metadata.providerOptions["mujiang-comfyui"].workflowParameters`。

## 时长、画幅和音轨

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
