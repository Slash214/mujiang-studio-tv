# 幕匠 ComfyUI

在源码工作台启动时，宿主从本目录登记生成接口 `mujiang-comfyui`。渠道默认连接 `http://127.0.0.1:8188`，认证方式为 `none`。能力为 `image`、`video`、`audio`，作用域为 `user.custom-channel`、`canvas`、`creation`、`agent`。

## 设置页与模型目录

- 通过既有 `GET /api/workspace/model-config` 读取当前配置及版本，`PUT /api/workspace/model-config` 提交 `{config,expectedRevision}`。更新时保留配置中的其他渠道和属性。
- 编辑 `config.comfyUI.workflows[]`。每条定义使用原有 `workflowId`、`title`、`capability`、`usageSlot`、`workflowJson` 和 `fields[]`。用途默认项保存在 `config.comfyUI.defaultWorkflows[usageSlot]`。默认项和模型选择都以工作流 ID 标识，工作流改名只改标题。
- 设置页建立 ID 为 `mujiang-comfyui` 的自定义渠道，`interfaceType` 为 `mujiang-comfyui`，地址采用 `comfyUI.baseUrl`。用正常的渠道模型目录刷新 / 保存流程写入模型和各自的媒体类型。目录返回的原始模型 ID 为 `workflowId`，画布的 `metadata.model` 取 `mujiang-comfyui::<workflowId>`。若使用自定义渠道 ID，迁移时传入相同的 `--channel`。
- 字段沿用 `nodeId`、`fieldName`、`enabled`、`source`、`fieldValue`、`sourceIndex` 或 `imageOrder`、`required`、`options`、`min/max/step`、`randomEnabled`。提示词、参考素材和标量由执行时从生成请求注入。Director 保留保存的时间轴帧数及二采尺寸。
- 未配置工作流时，模型目录沿用 ComfyUI 用户目录的已保存 JSON。编辑器格式转换、App Mode、参考素材上传和任务查询复用上游 `bfbd3caf` 的实现。
- 节点单独设置的值通过 `metadata.providerOptions["mujiang-comfyui"].workflowParameters` 传入，按 `field:<nodeId>:<fieldName>` 和 `random:<nodeId>:<fieldName>` 存储。迁移会一并搬运已有的节点参数。

## 离线迁移演练

在独立的工作区数据副本 `.local/migration-rehearsal-<日期>` 内运行：

```sh
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --dry-run
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --apply
python scripts/mujiang/migrate-comfyui-nodes.py .local/migration-rehearsal-<日期> --rollback
```

脚本修改当前画布文档，历史快照保留原版本。预演报告和原文回滚文件留在副本内。应用前核对报告指纹和版本，回滚前核对迁移后的指纹和版本。修改按事务提交。
