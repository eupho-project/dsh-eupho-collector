import { lstatSync, realpathSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { createConnection } from 'node:net'

export const HELP = `Eupho 对话采集 • 在 DSH 主机的私人终端操作，不要把命令交给聊天助手
新版请使用 DSH 网页「插件 → Eupho 对话采集」。以下仅限旧版显式配置的私人目录。
确认系统账号、DSH_HOME 和 profile 均只归你使用，不接收其他用户或自动化输入。
  export DSH_EUPHO_DIR="$HOME/.local/state/eupho-private"
  node cli.js login --dir "$DSH_EUPHO_DIR" --url https://服务器 --username 账号
  在同一环境启动已安装本插件的 DSH，或让服务继承 DSH_EUPHO_DIR 再重启。
  node manage.js --dir "$DSH_EUPHO_DIR" media image,audio,video,file   # 也可 none
  node manage.js --dir "$DSH_EUPHO_DIR" exclude project 项目名        # 按需，启用前设置
  node manage.js --dir "$DSH_EUPHO_DIR" status                        # 核对登录回执和策略
  node manage.js --dir "$DSH_EUPHO_DIR" enable --exclusive-profile
启用即同步所有未排除项目的新增可见对话。暂停停止新采集和后续发送，不撤回在途请求或原件。
旧队列不会删除；恢复或放宽策略后会续传。补传也需先预览、再确认。

node manage.js --dir /absolute/private/path <命令>
  status                           查看绑定、策略、错误和队列
  enable --exclusive-profile       确认独占 DSH_HOME、profile、系统账号，启用后开始同步
  pause | resume                   暂停采集及发送 / 从现在恢复
  exclude session ID               排除会话；用 include 解除
  exclude project NAME             排除同名项目；用 include 解除
  media none | image,audio,video,file  启用前必选；可仅选其中几类，none 仅占位
  limit MiB                        设置单附件上限 1–512，默认 64
  preview FROM_Z TO_Z [ID]         按 UTC 起止（左闭右开）预览完整轮次
  export ID                        预览单会话全部可用轮次，不直接发送
  confirm CODE                     5 分钟内确认仅补传上次预览中的未变化内容
排除或暂停无法撤回已发出的请求。不要在多用户或自动化共享环境中启用。`

export function socketPath(dir) {
  if (!dir || !isAbsolute(dir) || realpathSync(dir) !== resolve(dir)) throw Error('invalid-directory')
  const stat = lstatSync(dir)
  const socket = join(dir, 'collector.sock')
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077 || Buffer.byteLength(socket) > 100)
    throw Error('unsafe-directory')
  return socket
}
export function request(dir, args) {
  return new Promise((resolve, reject) => {
    const client = createConnection(socketPath(dir))
    let data = ''
    client.setEncoding('utf8')
    client.on('connect', () => client.write(JSON.stringify(args) + '\n'))
    client.on('data', chunk => { data += chunk })
    client.on('end', () => {
      try { resolve(JSON.parse(data)) } catch { reject(Error('invalid-response')) }
    })
    client.on('error', reject)
  })
}
if (import.meta.main) {
  const [flag, dir, ...args] = process.argv.slice(2)
  if (flag !== '--dir' || !args.length || args[0] === 'help') console.log(HELP)
  else {
    try {
      const { result, error } = await request(dir, args)
      if (error) { console.error(error); process.exitCode = 1 }
      else console.log(JSON.stringify(result, null, 2))
    } catch {
      console.error('无法连接本机插件。检查 DSH 是否运行、DSH_EUPHO_DIR 与 --dir 是否一致，以及目录是否为本人独占 0700 绝对路径。')
      process.exitCode = 1
    }
  }
}
