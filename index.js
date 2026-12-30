import { createServer } from 'node:net'
import { once } from 'node:events'
import { Sync } from './sync.js'
import { Collector, ControlError } from './collector.js'
import { socketPath } from './manage.js'

export const name = 'eupho-collector'
export const inject = ['profileContext', 'sessionQuery', 'sessions', 'attachments', 'workingDirectory', 'workspaceRegistry']

/** No Web RPC, agent tool, session command, or shared-user authorization fallback. */
export async function apply(ctx) {
  const dir = process.env.DSH_EUPHO_DIR
  if (!dir) return
  const clients = new Set()
  let collector
  const server = createServer(client => {
    clients.add(client)
    client.on('error', () => client.destroy())
    client.on('close', () => clients.delete(client))
    client.setTimeout(10_000, () => client.destroy())
    client.setEncoding('utf8')
    let input = ''
    function receive(part) {
      input += part
      if (input.length > 8192) return client.destroy()
      if (!input.includes('\n')) return
      client.off('data', receive)
      client.pause()
      client.setTimeout(0)
      void Promise.resolve().then(() => {
        const args = JSON.parse(input)
        if (!Array.isArray(args) || !args.every(a => typeof a === 'string' && a)) throw Error('invalid-command')
        return collector.command(args)
      }).then(result => client.end(JSON.stringify({ result })), err => {
        const error = err instanceof ControlError ? err.message : '未完成。请检查登录、权限和统计；补传可能已部分入队，可重新预览。'
        client.end(JSON.stringify({ error }))
      })
    }
    client.on('data', receive)
  })
  // Listen before opening Sync: a second Host must not read or drain the same queue.
  server.listen(socketPath(dir))
  await once(server, 'listening')
  try {
    collector = new Collector(ctx, dir, () => new Sync({ dir }))
    ctx.on('session/event', (session, event) => collector.event(session, event))
    const timer = setInterval(() => collector.drain(), 60_000)
    timer.unref()
    ctx.effect(() => async () => {
      clearInterval(timer)
      for (const client of clients) client.destroy()
      await collector.close()
      server.close()
    }, 'eupho-collector')
    collector.drain()
  } catch {
    await collector?.close()
    server.close()
    throw Error('Eupho 采集未启动，请检查专属 profile、绑定目录和本机登录。')
  }
}
