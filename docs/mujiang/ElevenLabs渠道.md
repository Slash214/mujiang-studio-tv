# ElevenLabs 角色配音

源码工作台首次发现启用的插件时，会登记一个初始关闭的 ElevenLabs 渠道。用户在幕匠渠道设置中填写自己的密钥、启用渠道，再选择 **ElevenLabs 角色配音** 作为默认音频模型。重启会保留已有设置。

插件使用 `eleven_multilingual_v2`。画布读取角色当前版本的音色，传入该角色的 Voice ID。合成请求只发到官方 HTTPS 端点，直接接收 MP3。查看模型目录、规划绑定、应用绑定和回滚均无需调用 ElevenLabs。实际合成会产生费用。[ElevenLabs 语音合成接口](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

## 《既往》演练

脚本需要 Python 3、仓库使用的 Go 工具链和可用的 CGO SQLite 编译环境。目标为独立的 `.local/demo-workbench-20261129`。先让演练画布停止编辑。计划与回执保存在副本的 `elevenlabs-plans/` 中，包含本地画布内容，应保留在 Git 之外。

**A 步建立项目和角色卡。** 脚本调用项目服务建立《既往》及其默认工作流，按“角色_姓名”逐一定位 12 张原图，在每张图旁新增一张正式角色引用卡，并把画布关联至该项目。卡片记录角色资产和当前版本。已有服务端图片资源可作为主参考图，仅有旧浏览器存储标识的图片保留在原节点上。

**B 步绑定已确认音色。** 用户确认表包含 14 项。前 12 个画布角色各获一个新的角色版本。风怜和旁白各有独立的项目角色资产，可按需插入画布。绑定通过角色服务完成，`voice_profiles.voice_key` 保存 ElevenLabs Voice ID，`character_voice_bindings` 将音色关联到角色版本。画布显示字段随当前版本刷新。Voice Design 候选 ID 是否已保存至用户账号仍待用户账号验证。

在 PowerShell 的仓库根目录运行以下命令。将画布 ID 和确认表位置替换为本次演练的值。确认表沿用本地选音表格式，每行前三列依次是角色、候选编号和反引号包裹的 Voice ID。

```powershell
$tool = 'scripts/mujiang/elevenlabs-migrate.py'
$target = @('--workspace', '.local/demo-workbench-20261129', '--canvas', '<画布 ID>')
$a = python $tool A dry-run @target | ConvertFrom-Json
python $tool A apply @target --plan-id $a.planId
$b = python $tool B dry-run @target --confirmed-map .local/elevenlabs-voice-map.md | ConvertFrom-Json
python $tool B apply @target --plan-id $b.planId
python $tool B rollback @target --plan-id $b.planId
python $tool A rollback @target --plan-id $a.planId
```

dry-run 读取目标画布并写本地计划。apply 核对计划摘要、画布版本、归属及角色状态，在同一数据库事务内保存变化并生成回执。已应用的计划可重复核对。回滚按 B、A 的顺序执行，仅撤回本次创建或更新的记录；发现后续编辑或其他引用会终止。回滚后原画布内容恢复，修订号继续递增。
