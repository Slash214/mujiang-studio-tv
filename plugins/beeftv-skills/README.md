# BeefTV Skills 官方接入包

`skills/beeftv-canvas`、`skills/beeftv-h3-prompt`、`skills/beeftv-climax-first`、`skills/beeftv-media-review` 与 `skills/beeftv-timeline-deliver` 是桌面版「一键接入 Claude Code / Codex」同步安装的同一套官方技能，其中四份创作技能也同步进入内置助手默认技能库。这里的文件是唯一可编辑来源，后端嵌入副本与内置种子由 `scripts/sync-agent-skill.mjs` 同步。

- 仓库 `.agents/plugins/marketplace.json` 与 `.claude-plugin/marketplace.json`：各宿主的仓库来源入口。
- `skills/`：
  - `beeftv-canvas`：BeefTV 画布工作方法、7 个能力命名空间与按需发现规范。
  - `beeftv-h3-prompt`：MiniMax H3 / H3 Max 英文结构化音视频提示词与五种模式配法。
  - `beeftv-climax-first`：高潮优先与双向接镜（抽首尾帧 + L2V/FL2V/I2V）。
  - `beeftv-media-review`：最低必要媒体审片与单镜原地修复。
  - `beeftv-timeline-deliver`：按真实时长排轨、旁白精剪、多行字幕与一键交付。
