# 旧 origin 素材补传

本工具把一个已关闭的工作区副本和一个旧 origin 的 IndexedDB 导出合成为新的工作区副本。源副本和旧浏览器数据保留。输出包的 `data/` 是可独立打开的工作区，`receipt.json` 保存计划号、前后目录摘要、资源与文件夹映射。部署切换由工作区负责人单独处理。

## 准备输入

1. 在私有浏览器配置副本中打开旧 origin，选中原工作区。在开发者工具 Snippets 运行同目录的 `export-old-origin.js`，选择空目录。导出器在同一个只读事务内取得当前命名空间的素材、草稿、删除记录、分类和媒体 Blob，按 SHA-256 写原始文件，最后写 `snapshot.json`。导出含私有素材，请保存在本机。
2. 使用已经停写、已正常关闭且 WAL 已 checkpoint 的完整工作区备份作为 `--copy`。在这个副本根目录新建空文件 `.m13-offline-copy`。目录及其祖先应为普通目录，不含链接、junction 或共享的硬链接文件。使用同一版本的后端和 Go 工具链。
3. 在仓库根目录执行以下命令。示例中的路径均为独立副本路径，按环境替换。工具不会连接已有后端端口。Go helper 复用当前 checkout 的 handler，在临时副本中启动带临时令牌的回环服务，跳过后台任务 worker。

```powershell
python scripts/mujiang/build_copy_api.py ./copy-api.exe
python scripts/mujiang/backfill.py dry-run --copy ./before --export ./origin-export --select asset-123
python scripts/mujiang/backfill.py apply --copy ./before --export ./origin-export --select asset-123 --plan-id PLAN_ID --api-helper ./copy-api.exe --output ./applied
python scripts/mujiang/backfill.py rollback --copy ./before --applied ./applied --plan-id PLAN_ID --output ./rolled-back
```

`--select` 可重复。默认处理当前画布图片、视频与音频节点的主媒体键、已存在的素材记录，以及当前画布或项目通过素材 ID 明确引用的记录。仅共享一个文件或名称不能证明两个素材具有同一身份。没有当前引用的旧记录会列入 `issues`，需要用户逐个选定。导出中的 tombstone、删除草稿及已删除生成素材 ID 优先于手选。已有后端资源绑定优先保留。只绑定媒体键的节点可以补传媒体，过程中不会凭该键新建素材记录。

## 审阅与重放

- 查看 dry-run 的 `issues`、`nodes`、`assets`、`media` 和 `folders`，确认范围后使用同一组参数执行 apply。缺失、歧义和不支持的记录跳过。导出文件字节或摘要错误会终止执行。没有持久键的视频临时封面会列入报告。
- 计划号覆盖原始工作区目录摘要、导出清单摘要、选择范围、可执行绑定、缺失项和复用目标。相同所有者、媒体类型、长度及实际字节哈希一致的本地资源可复用。上传采用上游分片接口，素材、文件夹与画布通过上游 API 保存。每个资源 GET 回读核对 SHA-256，并复查素材绑定、分类和画布绑定。
- Apply 在独立临时目录完成所有写入和复核后，发布一个新的输出包。同次计划重复执行会核对已发布包的摘要。中途失败保留原始副本，修正原因后重跑。操作期间请保持输入副本离线。
- Rollback 对比原始副本和已发布副本的完整文件树摘要，另行输出字节一致的回退副本。后来新增的任务、引用、文件或其他写入均会阻止回退。正常打开数据库也可能引起文件变化；遇到拒绝时保留现有版本，另行人工处理。
- 支持本地 ready 资源、单工作区及当前导出器能够读取的主媒体键。节点另有独立内容、元数据与 Blob 不符或分类歧义时应核查报告。项目历史、任务历史和生成缓存不作为复活旧素材的依据。

## 独立演练

Python 3.11+、Go/CGO、FFmpeg、Node、web 工作区 Playwright 和 Chrome 可用于下列检查。演练从空目录开始，创建 PNG、WAV、MP4，使用独立 Chromium 上下文写入真实 IndexedDB，并走正式导出脚本。演练将目录选择器指向浏览器私有文件系统，其他存储和文件写入仍使用浏览器 API。可用 `M13_CHROMIUM_CHANNEL` 选择已安装的浏览器渠道。

```powershell
python -B -m unittest discover -s scripts/mujiang -p test_backfill.py -v
python -B scripts/mujiang/rehearse.py ./copy-api.exe
```
