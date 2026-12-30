# DSH → Eupho 对话采集器

本地 Host bundle，针对 DSH Web **0.2.2-rc.5**、Node.js ≥24、支持 Unix 域套接字和系统 Secret Service 的 Linux 环境。按 [AI Conversation Format v1](https://github.com/eupho-project/eupho-formats/blob/62b4542c866ee1d9889b1f0acf6e97bfbc4c8838/docs/ai-conversation/README.md) 每轮封存，经持久队列上传至同一个 Eupho 实例和账号。登录及重试细节见 [SYNC.md](SYNC.md)。这是源码，不会自行安装、授权或回填。

**只适用于单人专用环境。** 系统账号、DSH_HOME（不仅仅是 profile）、profile、历史库和绑定目录必须从一开始就只属于一个人。禁止共享 Web 入口、访客、借用所有者身份的自动化、共用系统账号或不受信任的插件/进程。DSH 的 owner Web 请求不能区分实际操作者；本地套接字也不能区分同一 Unix 用户运行的程序。这样部署不安全时请不要启用。发现有 `principal` 的其他用户输入时，采集器会停止并锁定，不允许跨账号导出；这不是多租户隔离机制。

## 首次使用

以下是供本人在 **DSH 主机的私人终端** 执行的步骤，不是聊天命令。操作前先审查目标服务器、备份策略与数据范围。正文、标题、模型及允许的附件可能含敏感信息；内容不作自动脱敏。已发送的原件不能通过此插件撤回。

1. 进入本仓库。选择本人独占的绝对目录，须为 0700、无符号链接，位于仓库和工作区之外；包含 `/collector.sock` 的路径不超过 100 字节。登录仅绑定，不开始采集。口令由终端无回显询问，令牌由系统密钥环保管，不能写进插件配置、命令参数或项目文件。

   ```sh
   export DSH_EUPHO_DIR="$HOME/.local/state/eupho-private"
   node cli.js login --dir "$DSH_EUPHO_DIR" --url https://eupho.example.org --username YOUR_USER
   ```

2. 确认回执中的实例、账号正确。让 DSH Host 启动环境继承同一个 `DSH_EUPHO_DIR`（服务启动时需要在服务环境中传递，另开终端 export 不会影响运行中的进程）。经本人授权后，可在插件管理器的「添加插件」选择本仓库目录；已安装时按管理器提示重启。未设置该环境变量时入口不启动。只运行一个使用该目录的 Host。
3. **先选择附件与排除项，再启用**。示例采用四类附件；改成 `media none` 只存不可用占位，或指定逗号分隔的子集。没有白名单：启用后会覆盖所有未排除项目和主会话。项目以显示名精确匹配，同名一起排除；若显示名无法安全写入归档，已设置任一项目排除时保守跳过，不回退到另一个项目名；重命名后应核对旧、新名称是否都需排除。

   ```sh
   ctl() { node manage.js --dir "$DSH_EUPHO_DIR" "$@"; }
   ctl media image,audio,video,file
   ctl limit 64                       # 可选，单附件 1–512 MiB，默认 64
   ctl exclude project '私人项目'      # 可选，替换为实际显示名
   ctl exclude session 'SESSION_ID'   # 可选，替换为实际会话 ID
   ctl status                         # 核对 login 目标和采集策略，尚未采集
   ctl enable --exclusive-profile     # 确认专属环境，开始增量采集
   ctl status
   ```

## 管理和补传

- 运行 `node manage.js help` 可查看首用流程。`ctl status` 中 `state` 是采集开关，`sending` 是发送状态；`queue.pending` 包含策略搁置的 `held`，`sent` 为已送达轮次，`failed` 为失败轮次，`blocked` 表示当前发送被锁定。`localErrors` 是本次运行未能转换或入队的次数，不含正文。未打开队列时不要求访问凭据。
- `ctl pause` 停止新增采集、历史任务及后续发送，并请求中止在途操作；不能保证取消服务器已经收到的请求。`ctl resume` 从此刻继续，不补暂停期间的输入。暂停、策略修改、重启会丢弃内存中尚未封存的轮次与预览，不清空持久队列。`ctl include project '名称'`、`ctl include session 'ID'` 解除排除；放宽策略或恢复后旧队列可继续发送，收紧策略时不再发送不合规的整轮。已封存轮次不会因改策略而重新生成。
- 历史仅在显式预览和确认时读取。日期必须带 UTC `Z`，范围左闭右开，只选完整轮次。`export` 是单会话上传预览，不是本地 ZIP。预览列出会话 ID、目标、轮次、附件数量与预计字节、不可用、已去重及无法读取数量，不预读附件字节、不显示正文。**检查范围后再确认**；5 分钟内仅上一次预览的确认码有效且只能使用一次。确认重新查询并按内容摘要匹配，跳过变化、新增、已有的轮次；仅代表本机入队，非服务端送达。中途失败可重新预览核对剩余量。

  ```sh
  ctl preview 2026-01-01T00:00:00Z 2026-02-01T00:00:00Z  # 可在末尾追加会话 ID
  # 或：ctl export 'SESSION_ID'
  ctl confirm CODE_FROM_PREVIEW
  ctl status
  ```

- `sessionQuery` 只能按会话读取完整事件快照，因此预览前先按会话头排除已知不应读取的会话，再本机筛选日期、项目变更及来源。不支持的会话、缺少可靠来源、跨界或尚未结束的轮次不上传。实时模式只处理当前进程收到的新事件，不会在启动时遍历历史；崩溃、暂停或重启导致的缺口可主动预览补传。

## 采集边界

- 使用 Host 的 `session/event`、`sessionQuery.listSessions/readSession`、`workingDirectory.get`、`workspaceRegistry.list`、`attachments.readImage/readFileStream`。既不读取 DSH 配置或会话文件，也不注册供模型或其他 Web 用户调用的导出接口。只在私有目录内保存插件策略、目标标识及队列，`collector.json` 的绑定校验涵盖 profile、DSH 主目录和本机用户。丢失策略后不会接管旧队列。
- 只接收有匹配 `agent/inbox/spliced` 和 `user/message` 的 owner Web 提示或中途追加（`source.kind=user`、`rpcId`、无 `principal`），取原始入列内容，不取预处理追加文本。空的人工 `retry` 不生成虚假用户文字。主会话中真人 `/goal` 命令或真人交互建立的目标，仅匹配活动目标 ID、修订和轮次的续轮标为 `goal`；不记录合成续轮提示。未观察到目标来源时宁缺不猜。CLI/ACP 或旧日志缺 Web 来源证明时不纳入。
- 只接收已提交的助手 `text`、直接图片和中断前可见片段，包含进度与最终消息；不收系统、记忆、注入、工具正文、流、推理或失败尝试。跳过定时任务、自动来源、子代理、fork 继承前缀和替换事件。按本次可见的 `session/title` 记录标题，模型取消息来源；项目仅取安全显示名，仅未命名时用工作目录末段，不传完整目录。轮内切换项目时跳过该轮。普通 fork 缺来源 ID 时不猜父会话。
- DSH 图片使用已规范化的持久引用，普通上传文件保留原字节；普通文件没有 MIME 字段，按常见扩展名分类，其余为 `application/octet-stream`。类别不是内容检测，若需完全排除附件请用 `media none`。图片生成插件 0.12.5 仅接受 `generate_image`、`edit_image`、`generate_images` 同轮同一步、同调用 ID 和序号匹配的成功展示卡里的栅格图片引用；不收工具文字、提示、路径、SVG 或原件键。`present` 仅声明可变文件路径，不读取、不追踪，按不可用附件处理。策略排除不带文件名、长度或摘要；缺失、损坏、不支持及超限分别保守占位。正文的链接和路径始终只作文字。

## 开发与验证

`node --test test-plugin.js` 在本仓库内用合成事件、内存队列替身和临时私有 socket 测试，不安装 DSH、不读取真实对话或密钥、不联网。`convertTurn({conversation, turn, messages, assets})` 是 [纯转换函数](convert.js)，输入须先由[事件适配层](events.js)完成归属过滤；`pending` 仅为交给 `Sync.enqueue` 的中间状态，不能直接作为 ACF 原件上传。静态源码与离线测试不代表已实机启用、真实对话验证或远端交付。

## 许可证

本项目采用 [Apache License 2.0](LICENSE)。第三方依赖适用各自的许可。
