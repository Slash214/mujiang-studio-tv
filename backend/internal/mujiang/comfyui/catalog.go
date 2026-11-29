package comfyui

import "infinite-canvas/backend/internal/modelcatalog"

// CatalogChannelID 是本机 ComfyUI 在 Agent 模型目录里的渠道 ID。
const CatalogChannelID = "comfyui-local"

// ModelOptionPrefix 和前端 web/src/lib/canvas/comfyui-model-option.ts 的
// COMFYUI_MODEL_OPTION_PREFIX 保持一致，Agent 和画布用同一个模型 ID。
const ModelOptionPrefix = "comfyui::"

// CatalogChannel 把本地模型配置快照（PUT /workspace/model-config 保存的整份
// AiConfig）里的 comfyUI 工作流转成 Agent 模型目录的一个渠道。
// 未启用、没有 baseUrl、或没有可用工作流时返回 nil。
//
// M6：待 T1 后实现。目前总是返回 nil，所以 model.catalog 看不到 ComfyUI 工作流。
func CatalogChannel(snapshot []byte) (*modelcatalog.PublicChannelCatalog, error) {
	return nil, nil
}
