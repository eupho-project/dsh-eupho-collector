# 登录、同步与验证

请先看 [启用和管理](README.md)。这里只说明 Host 到 Eupho 的边界。协议依据：[Core ba2eef7 / 0.20.0](https://github.com/eupho-project/eupho-server/blob/ba2eef7ccc580b173d828a141e44458f64294866/docs/api/README.md)、[账号](https://github.com/eupho-project/eupho-server/blob/ba2eef7ccc580b173d828a141e44458f64294866/docs/api/accounts.md)和[原件](https://github.com/eupho-project/eupho-server/blob/ba2eef7ccc580b173d828a141e44458f64294866/docs/api/raw-data.md)。

## 使用前提

- 专属 Linux 用户和独占的 DSH Web 环境。使用 Node 24、`secret-tool` 与可解锁的 Secret Service；终端和 Host 必须能访问同一个密钥环。无图形会话的服务端若未配置密钥服务，不要以明文文件或聊天消息作替代。使用可信的程序搜索路径。密钥环、0700 目录和本地 socket 不能隔离同一 Unix 用户的其他进程或拥有本机执行权的工具。
- 先确认目标的具体实例、账号、HTTPS 证书和用户授权。服务器地址只接受 HTTPS origin（无子路径、参数、凭据）；禁重定向。仅接受 `normal`、支持 `dev0-3` 的地址。请事先在目标实例准备处理器，单独批准对应原件类型的处理。未授权/未在线时，上传仍能成功，但只生成 `base`，恢复后要显式补处理，重传并不会补派。
- 在私人终端执行 `node cli.js login --dir "$DSH_EUPHO_DIR" --url https://eupho.example.org --username USER`。登录先查 `/info`，再用持久设备 ID 登录，核对 `/users/me`，只把令牌写入密钥环。首次确认启用前核对终端回执中的实例及账号 ID。不要将口令、令牌或队列目录放入仓库。账号切换须暂停旧插件，使用不同的独占目录、重新登录和明确授权。新目录是独立安装身份，不继承去重索引，不能拿它无差别重传历史。

## 数据及恢复

1. 一轮结束，按授权范围过滤。SQLite 事务中按块读入附件，核对长度与摘要；JSON 和附件全部成功才提交。单轮 JSON 不超过 4 MiB。附件复用键限定在同一绑定和逻辑来源内，包含用户/助手角色、媒体类型、质量、长度和摘要；不靠文件名或任意路径复用。跨轮仅复用目标已确认的附件；离线时多轮可能各自封存同一字节，避免放行的会话带出被暂停或排除轮次的文件名及时间。仅首次封存该会话中的轮次 ID，后续同 ID 不重新生成。原始事件未能写入队列时，先看 `localErrors`，排障后主动预览历史。
2. 待上传正文和附件以**未加密**的 SQLite 数据存放，建议使用加密卷、预留磁盘空间并限制备份。成功回执后释放对应字节，保留去重索引；这不是磁盘安全擦除。启用前确认可接受服务端目前不开放原件删除；删会话、关闭插件、收紧策略不撤回已送达的任何原件。
3. 发送前再次核对实例和账号。先以 `PUT` 上传附件，逐件核对 ID、大小、SHA-256 和时间回执，最后发对话 JSON。四项回执中时间只检查格式，不视为事件时间。首传 201、一致重发 200。禁止重新分配 ID 掩盖冲突。某附件已送达但对话失败时，附件仍在服务器，重启后继续未确认部分。禁止借引用在处理器内跨原件读取。
4. `pending` 包括离线、等待重试和按策略搁置的整轮。恢复、放宽媒体/大小范围或移除排除项可能恢复原队列；变更策略不会重写已封存请求。`sent` 仅计对话原件已确认，**不等于生成记录**。在 Eupho「处理任务」检查批次，再到已有「记录」应用选择 `ai_message`。阅读正文不要求获取附件；附件本身的授权另算。

| 状态 | 处理 |
|---|---|
| 网络中断、408、429、5xx | 保留原始字节、字段和 ID，退避 1 秒到 1 小时；新入队及每分钟检查。暂停时不重试。 |
| 401、403、密钥不可用 | 发送锁定，先暂停并检查权限；同账号重新登录并重启插件，核对策略后恢复。 |
| 实例/账号不一致、回执不匹配、异常响应 | 停发，保留现场先查明原因；不要改写绑定、删除队列或切换地址强行继续。 |
| 409、413、422 | 整轮保留在 `failed`，后续轮次仍可处理。先核对不可变 ID、限额及字段；本版不主动覆盖、自动换 ID 或自动降级已入队的附件。 |

## 可复现的隔离联测

- 本仓库 `node --test`：合成事件、临时目录、SQLite、私有控制 socket、模拟 HTTP 回执及错误。无账号、无真实联网、无真实密钥环访问。
- 跨仓联测需本仓库、[eupho-formats](https://github.com/eupho-project/eupho-formats/tree/62b4542c866ee1d9889b1f0acf6e97bfbc4c8838)、`eupho-ai-conversation` 位于同一父目录。准备固定 Core 源码（含 tests，修订 `ba2eef7ccc580b173d828a141e44458f64294866`）的独立 Python 3.14.8 环境，包含其运行依赖及 `jsonschema==4.25.1`。需 Linux、Node 24、OpenSSL。以下脚本**只新建临时集群**，不接受已有数据库、服务地址或用户身份。无本地归档时 Core 按固定摘要下载 PostgreSQL 17.12 程序；也可将原文件名的已缓存 JAR 作为唯一命令行参数。运行时只在回环地址监听随机 HTTPS 端口。

```sh
PYTHONPATH="$CORE_SOURCE" "$CORE_PYTHON" -B integration/check.py
# 可选：加载独立的已安装 DSH SessionStore，另用同级 eupho-records 的 Python 阅读方法
ACF_DSH_INSTALL="$DSH_INSTALL_DIR" ACF_CHECK_READER=1 PYTHONPATH="$CORE_SOURCE" \
  "$CORE_PYTHON" -B integration/check.py
```

`integration/send.mjs` 将合成事件送入采集路径，临时口令从进程标准输入传递，实例采用随机测试身份，测试不会写入密钥环。`integration/check.py` 使用真实 Core 的 HTTPS 认证、原件事务、任务领取、候选发布和数据库回读；处理器准入、用户输入授权及应用调用上下文由隔离夹具建立，直接调用处理器映射，非完整 Tenon 部署。可选阅读验证基线 Records `c7434b7`，只验证分类、正文、筛选和账号隔离，不模拟浏览器。另在处理器仓库测试实际 SDK 的 stdio 和 Pipe。没有安装插件、验证个人历史或操作正式实例。
