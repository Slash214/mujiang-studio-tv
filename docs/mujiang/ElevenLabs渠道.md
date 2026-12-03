# ElevenLabs 角色配音

源码工作台首次发现启用的插件时，会登记一个初始关闭的 ElevenLabs 渠道。用户在幕匠渠道设置中填写自己的密钥、启用渠道，再选择 **Eleven v4** 作为默认音频模型。重启会保留已有设置。

ElevenLabs 渠道首选 Eleven v4，音频节点也可选择 预览档 Eleven v4 Turbo、Eleven Flash v2.5，以及 Eleven v3 或 Eleven Multilingual v2。音色参数留空会沿用账号保存的音色设置；例如 v4 提供稳定度和相似度，v2 还可调整风格和语速。v4 在角色语言明确时提交语言代码（普通话使用 `zh`，粤语使用 `yue`）。画布读取角色当前版本的音色，传入该角色的 Voice ID。合成请求只发到官方 HTTPS 端点，直接接收 MP3。账号音色核验只查询 ElevenLabs 的声音目录。实际合成会产生费用。[ElevenLabs 语音合成接口](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

在角色设定的「表演与声音」里可以固定稳定度、相似度等参数。固定值用于引用该角色版本的每句配音，未固定的参数可以在节点设置里调整。v4 不支持 SSML `<break>`，可用标点或表演标签表达停顿。

普通配音与带时间戳配音默认输出 44.1 kHz、192 kbps 的 MP3。可在音频节点的「MP3 码率」改选 128 kbps。维护者可在插件 `package.json` 的渠道 provider 上配置 `defaultOutputFormat`，或在某个 `mujiangModels` 条目上设置同名字段覆盖渠道默认。节点选择优先。官方明确指出套餐不支持 192 kbps 且未报告扣费时，插件改用 128 kbps 请求一次。任务结果的 `audio.outputFormat` 记录实际请求格式，`audio.formatWarning` 说明回退原因。若回退也失败，错误同时说明两次请求的情况。[官方输出格式说明](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

音频节点可以勾选「保存字符时间戳」。任务保存音频资源及每个字符的起止秒数，包括中文标点。上游返回的 `character-cost` 记入任务用量和调用记录。[带时间戳的配音接口](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps)

声音设计默认用 `eleven_ttv_v3`，也可选 `eleven_multilingual_ttv_v2`。设计接口可传 `modelId`。描述为 20–1000 字符，试听文本为 100–1000 字符，短台词会按角色描述补足。[声音设计接口](https://elevenlabs.io/docs/api-reference/text-to-voice/design)

## 通过本地后端核验与建档

1. 向 `POST /api/voice-profiles/elevenlabs/verify` 提交 `{"voiceIds":["<Voice ID>"]}`，每批最多 14 个。响应的 `data.verifiedVoiceIds` 仅包含请求中在当前渠道账号查到的 ID。批量迁移时先逐项比对，任何 ID 缺失或查询失败均在写入前停止。
2. 向 `POST /api/voice-profiles/elevenlabs` 提交 `{"voiceId":"<Voice ID>","name":"<角色名>"}`。服务端使用已配置渠道重新核验，通过后返回 `data.profile`。使用返回的档案 ID 调用角色的 `PUT /api/projects/:id/characters/:assetId/voice`。
3. 关联画布时读取最新文档，保留已有名称、节点、连线和素材绑定，通过 `PUT /api/canvas-projects/:id` 提交带原修订号的 `project`。遇到版本冲突即停止，由操作者重新核对改动。

两项音色接口都由本机工作区处理，调用方只提交音色标识和档案信息。账号查询使用官方只读目录。[ElevenLabs 音色列表](https://elevenlabs.io/docs/api-reference/voices/search)

## 字符上限、预估和审批

每次提交前，插件按 Unicode 码点计算实际发送的整段台词，包含空格、换行和标点。单次默认上限为 200。维护者可在插件目录的 `billing.json` 调整正整数配置项 `maxCharactersPerRequest`。预估脚本和提交端读取同一配置。超限时返回实际字数与上限，配置无法读取或无效时也会停止提交。

将每一次拟提交的文本列为台词 JSON 数组的一行，如 `[{"role":"旁白","text":"天亮了。"}]`。在仓库根目录运行 `node scripts/mujiang/elevenlabs-estimate.mjs 台词.json`。输出包含总字符数、各角色字符数、基础 credits 和超限行号。超限时脚本返回退出码 2。

预估脚本针对 Multilingual v2，按 **每个文本字符 1 credit** 估算基础用量。声音库的自定义费率可能增加实际用量，预估不查询账号、套餐或声音费率。[ElevenLabs 定价](https://elevenlabs.io/pricing) · [声音费率说明](https://elevenlabs.io/docs/help-center/technical/how-do-i-find-the-model-id)

批量配音按以下顺序执行。

1. 先生成离线预估，拆分全部超限台词后重新计算。
2. 用 Orca `ask` 向统筹提交本批用途、角色、台词清单、总字符数、预计 credits 及已知声音附加费。统筹记录用量并请用户确认。
3. 用户确认后，仅生成该批已批准的台词。换词、增加台词或重新生成需要重新预估、确认。
4. 通过 MCP 生成时，插件声明 `agent` scope。用于开单的 MCP 客户端 credential 应设 `approvalMode: ask`，由用户在幕匠界面批准生成单；设置渠道密钥本身不会批准生成。

## 提交失败后的处理

400、401、402、403、404 按文本、凭据、额度、权限或音色问题提示并结束任务。已知 429 限流最多重试两次，频率限制使用指数退避加抖动，并发满或系统忙时等待；服务端要求长时间等待时结束本次提交。合成 POST 发出后遇到结果不明的服务器错误、请求超时或断网，宿主会记录 `submission_unknown` 并停止。任务 worker 不会重发台词或切换渠道。后端 `task.outcome` 在结果待核实时阻止重新生成。请先核对账号生成记录与用量；只有后端允许、用户重新确认并手动发起时，才可再次提交。

## 《既往》演练

以下 A、B 命令仅用于副本演练。正式数据的 B 步还需统筹单独放行，选音表确认只确定角色与音色的对应关系。

脚本需要 Python 3、仓库使用的 Go 工具链和可用的 CGO SQLite 编译环境。目标为独立的 `.local/demo-workbench-20261129`。先让演练画布停止编辑。计划与回执保存在副本的 `elevenlabs-plans/` 中，包含本地画布内容，应保留在 Git 之外。

**A 步建立项目和角色卡。** 脚本调用项目服务建立《既往》及其默认工作流，按“角色_姓名”逐一定位 12 张原图，在每张图旁新增一张正式角色引用卡，并把画布关联至该项目。卡片记录角色资产和当前版本。已有服务端图片资源可作为主参考图，仅有旧浏览器存储标识的图片保留在原节点上。

**B 步绑定已确认音色。** 用户确认表包含 14 项。前 12 个画布角色各获一个新的角色版本。风怜和旁白各有独立的项目角色资产，可按需插入画布。绑定通过角色服务完成，`voice_profiles.voice_key` 保存 ElevenLabs Voice ID，`character_voice_bindings` 将音色关联到角色版本。画布显示字段随当前版本刷新。Voice Design 候选 ID 是否已保存至用户账号仍待用户账号验证。

在 PowerShell 的仓库根目录运行以下命令。将画布 ID 和确认表位置替换为本次演练的值。确认表沿用本地选音表格式，每行前三列依次是角色、候选编号和反引号包裹的 Voice ID。

检查 A 步 dry-run 的 `missingImages`。它逐条列出缺少服务端引用的角色和原图节点；请先运行 `rebind-local-images.py`，重新 dry-run，确认修复结果后再按新 planId 建档。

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
