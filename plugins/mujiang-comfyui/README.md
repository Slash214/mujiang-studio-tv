# 幕匠 ComfyUI

幕匠 ComfyUI 将三个本地 H3 视频工作流接入 BeefTV。渠道 ID 与 `interfaceType` 均为 `mujiang-comfyui`，默认服务地址为 `http://127.0.0.1:8188`。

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

脚本修改当前画布文档，历史快照保留原版本。预演报告和原文回滚文件留在副本内。应用前核对报告指纹和版本，回滚前核对迁移后的指纹和版本。修改按事务提交。
