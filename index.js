import { createServer } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Sync, directory } from './sync.js'
import { Collector, ControlError } from './collector.js'
import { NativeControl, readToken, route } from './native.js'
import { socketPath } from './manage.js'

export const name = 'eupho-collector'
export const inject = ['profileContext', 'sessionQuery', 'sessions', 'attachments', 'workingDirectory',
  'workspaceRegistry', 'connection', 'credentials']

// Only legacy installs that explicitly selected a directory need the CLI socket.
// Normal installs use a private per-profile directory, with no path length limit.
async function legacySocket(dir, control) {
  const clients = new Set()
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
        return control.command(args)
      }).then(result => client.end(JSON.stringify({ result })), err => {
        const error = err instanceof ControlError ? err.message : '未完成。请检查登录、权限和统计；补传可能已部分入队，可重新预览。'
        client.end(JSON.stringify({ error }))
      })
    }
    client.on('data', receive)
  })
  server.listen(socketPath(dir))
  await once(server, 'listening')
  return async () => {
    for (const client of clients) client.destroy()
    await new Promise(resolve => server.close(resolve))
  }
}

export async function apply(ctx) {
  const legacy = process.env.DSH_EUPHO_DIR
  const dir = directory(legacy || join(ctx.profileContext.dir, '.eupho-collector'))
  // A SQLite lock is released on process exit, including a crash. Never drain
  // the same queue concurrently from two DSH hosts.
  const lock = new DatabaseSync(join(dir, 'host.sqlite'))
  let closeSocket, control, releaseRoute, timer
  const cleanup = async () => {
    clearInterval(timer)
    try { await releaseRoute?.() }
    finally {
      try { await closeSocket?.() }
      finally { try { await control?.close() } finally { lock.close() } }
    }
  }
  try {
    lock.exec('BEGIN EXCLUSIVE')
    const collector = new Collector(ctx, dir, () => new Sync({ dir, readToken: binding => readToken(ctx.credentials, binding) }))
    control = new NativeControl(collector, ctx.credentials)
    if (legacy) closeSocket = await legacySocket(dir, control)
    releaseRoute = ctx.connection.fetch.register({
      path: route, methods: ['POST'], requestBody: 'buffered', fetch: request => control.request(request),
    })
    ctx.on('session/event', (session, event) => collector.event(session, event))
    timer = setInterval(() => collector.drain(), 60_000)
    timer.unref()
    ctx.effect(() => cleanup, 'eupho-collector')
    collector.drain()
  } catch {
    await cleanup()
    throw Error('Eupho 采集未启动，请检查目录权限、绑定身份以及是否已由其他 Host 使用。')
  }
}
