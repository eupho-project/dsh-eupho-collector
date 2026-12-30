// Owner-only DSH Web control plane. This is not a model tool or a separate HTTP listener.
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { renameSync, writeFileSync } from 'node:fs'
import { ControlError } from './collector.js'
import { installation, readBinding } from './sync.js'
import { Transport, SyncError, server, uuid } from './transport.js'

export const route = '/api/eupho-collector/control'
const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const identity = b => digest([b.url, b.instanceId, b.userId, b.deviceId])
const grantKey = b => 'eupho-collector/account-' + identity(b)
const limit = 64 * 1024
function check(ok, code = 'invalid-input') { if (!ok) throw new SyncError(code) }
const text = (value, size) => typeof value === 'string' && value.length > 0 && value.length <= size && !value.includes('\0')

function bindingAt(dir) {
  try { return readBinding(dir) } catch (err) {
    if (err.code !== 'ENOENT') throw new SyncError('invalid-binding')
    return null
  }
}

// Secret storage is explicit: a missing native grant must never fall back to a legacy keyring.
async function grant(credentials, binding) {
  try {
    const entry = await credentials.readRecord(grantKey(binding))
    const value = entry?.payload
    if (entry?.kind === 'grant' && value?.identity === identity(binding) && text(value.token, 32768) &&
        typeof value.expiresAt === 'string' && Number.isFinite(Date.parse(value.expiresAt))) return value
    return null
  } catch { throw new SyncError('credentials-unavailable') }
}
export async function readToken(credentials, binding) {
  const value = await grant(credentials, binding)
  check(value && Date.parse(value.expiresAt) > Date.now(), 'login-required')
  return value.token
}

const shapes = {
  status: [], probe: ['url'], login: ['url', 'instanceId', 'username', 'password'], logout: [],
  policy: ['media', 'maxMiB', 'excludedSessions', 'excludedProjects'], enable: ['exclusive'],
  pause: [], resume: [], retry: [], preview: ['from', 'to', 'session'], confirm: ['code'],
}
function validate(input) {
  check(input && typeof input === 'object' && !Array.isArray(input) && typeof input.action === 'string' && Object.hasOwn(shapes, input.action))
  const keys = ['action', 'revision', ...shapes[input.action]]
  check(Object.keys(input).every(key => keys.includes(key)))
  if (input.action === 'probe' || input.action === 'login') {
    check(text(input.url, 2048) && /^https:\/\/[^\s/?#@\\]+\/?$/i.test(input.url), 'expected-https-origin')
    server(input.url)
  }
  if (input.action === 'login') {
    check(typeof input.instanceId === 'string' && uuid.test(input.instanceId) && text(input.username, 128) &&
      text(input.password, 1024))
  }
}

export class NativeControl {
  #busy = false
  #version = randomUUID()
  #lifetime = new AbortController()
  #pending = new Set()
  constructor(collector, credentials, fetcher) {
    this.c = collector
    this.credentials = credentials
    this.fetcher = fetcher
  }
  invalidate() { this.#version = randomUUID() }
  revision(binding) { return digest([this.#version, this.c.state, binding && identity(binding), binding?.auth]) }
  async status() {
    const binding = bindingAt(this.c.dir)
    const revision = this.revision(binding)
    const status = this.c.status()
    status.login = null
    if (binding) {
      const { url, instanceId, userId } = binding
      const legacy = binding.auth !== 'dsh'
      let saved = null
      if (!legacy) {
        try { saved = await grant(this.credentials, binding) }
        catch { status.credentialError = 'credentials-unavailable' }
      }
      status.login = { url, instanceId, userId, legacy,
        authenticated: Boolean(saved && Date.parse(saved.expiresAt) > Date.now()), expiresAt: saved?.expiresAt }
    }
    return { ...status, revision }
  }
  async login(input, prior, signal) {
    const c = this.c
    check(!c.state.active, 'pause-first')
    const client = new Transport(input.url, this.fetcher)
    const deviceId = installation(c.dir)
    check(!prior || (prior.url === client.url && prior.instanceId === input.instanceId && prior.deviceId === deviceId), 'instance-mismatch')
    check(!c.state.binding || prior, 'invalid-binding')
    let auth
    try {
      auth = await client.login(input.username, input.password, deviceId, input.instanceId, signal)
    } finally { input.password = '' }
    const next = { url: client.url, deviceId, instanceId: auth.instanceId, userId: auth.userId, auth: 'dsh' }
    try {
      signal.throwIfAborted()
      check(!prior || identity(prior) === identity(next), 'account-mismatch')
      check(!c.state.binding || (c.state.binding.userId === next.userId && c.state.binding.instanceId === next.instanceId), 'account-mismatch')
      check(!c.state.shared && !c.state.active && input.revision === this.revision(bindingAt(c.dir)), 'stale-state')
      await c.releaseQueue()
      signal.throwIfAborted()
      const key = grantKey(next)
      const payload = { token: auth.token, expiresAt: auth.expiresAt, identity: identity(next) }
      try {
        await this.credentials.modifyRecord(key, async () => ({ kind: 'grant', payload }))
        check((await grant(this.credentials, next))?.token === auth.token, 'credentials-unavailable')
      } catch { throw new SyncError('credentials-unavailable') }
      const path = join(c.dir, 'binding.json')
      if (!prior) writeFileSync(path, JSON.stringify(next), { mode: 0o600, flush: true, flag: 'wx' })
      else if (prior.auth !== 'dsh') {
        const temp = path + '.' + randomUUID()
        writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flush: true, flag: 'wx' })
        renameSync(temp, path)
      }
    } catch (err) {
      await client.logout(auth.token, signal).catch(() => {})
      throw err
    }
    c.preview = undefined
    this.invalidate()
    return this.status()
  }
  async logout(binding, signal) {
    const c = this.c
    check(binding?.auth === 'dsh', 'login-required')
    await c.command(['pause'])
    await c.releaseQueue()
    const current = await grant(this.credentials, binding)
    try { await this.credentials.deleteRecord(grantKey(binding)) }
    catch { throw new SyncError('credentials-unavailable') }
    this.invalidate()
    let revocation = 'unknown'
    if (current) {
      const client = new Transport(binding.url, this.fetcher)
      try {
        await client.info(binding.instanceId, signal)
        await client.logout(current.token, signal)
        revocation = 'confirmed'
      } catch { /* Do not restore a local credential on an ambiguous network response. */ }
    }
    return { ...await this.status(), revocation }
  }
  async execute(input, signal) {
    const c = this.c
    validate(input)
    signal.throwIfAborted()
    if (input.action === 'status') return this.status()
    const bound = bindingAt(c.dir)
    if (input.action === 'probe') {
      const client = new Transport(input.url, this.fetcher)
      check(!bound || bound.url === client.url, 'instance-mismatch')
      return { url: client.url, instanceId: await client.info(bound?.instanceId, signal) }
    }
    check(this.revision(bound) === input.revision, 'stale-state')
    if (input.action === 'pause') {
      await c.command(['pause'])
      return this.status()
    }
    check(!this.#busy, 'busy')
    this.#busy = true
    try {
      if (input.action === 'logout') return await this.logout(bound, signal)
      check(!c.state.shared, 'shared-profile')
      if (input.action === 'login') return await this.login(input, bound, signal)
      if (input.action === 'policy') {
        c.savePolicy(input)
        return await this.status()
      }
      check(bound?.auth === 'dsh', 'login-required')
      await readToken(this.credentials, bound)
      signal.throwIfAborted()
      check(this.revision(bindingAt(c.dir)) === input.revision, 'stale-state')
      switch (input.action) {
        case 'enable':
          check(input.exclusive === true)
          await c.command(['enable', '--exclusive-profile'])
          break
        case 'resume': case 'retry':
          await c.command([input.action])
          break
        case 'preview': {
          const { from, to, session } = input
          check(session === undefined || text(session, 256))
          const single = from === undefined && to === undefined
          check(single ? session : text(from, 32) && text(to, 32))
          const result = await c.command(single ? ['export', session] : ['preview', from, to, session])
          const { confirmWithin5Minutes, ...view } = result
          return { ...view, code: confirmWithin5Minutes?.slice('confirm '.length) }
        }
        case 'confirm':
          check(text(input.code, 64) && c.preview?.code === input.code && c.preview.expires > Date.now(), 'invalid-preview')
          return await c.command(['confirm', input.code])
        default: throw new SyncError('invalid-input')
      }
      return await this.status()
    } finally { this.#busy = false }
  }
  async command(args) {
    if (this.#busy && !['pause', 'status'].includes(args[0])) throw new ControlError('网页操作尚未结束。')
    if (args[0] === 'enable' || args[0] === 'resume') {
      const b = bindingAt(this.c.dir)
      if (b?.auth === 'dsh') await readToken(this.credentials, b)
    }
    return this.c.command(args)
  }
  request(request) {
    const task = this.#handle(request)
    this.#pending.add(task)
    return task.finally(() => this.#pending.delete(task))
  }
  async #handle(request) {
    const reply = (status, body) => Response.json(body, { status, headers: {
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    } })
    try {
      // DSH's exact route already authenticates the owner. Do not accept other
      // origins, forms or simple cross-site requests, even with an owner cookie.
      const headers = request.headers
      const origin = URL.parse(headers.get('origin') ?? '')
      const url = new URL(request.url)
      if (request.method !== 'POST' || url.pathname !== route || url.search ||
          headers.get('x-eupho-client') !== 'settings-v1' || headers.get('sec-fetch-site') !== 'same-origin' ||
          !origin || origin.host !== headers.get('host') ||
          !(origin.protocol === 'https:' || (origin.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(origin.hostname)))) {
        return reply(403, { error: 'forbidden' })
      }
      check(headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json')
      check(!(Number(headers.get('content-length')) > limit))
      const bytes = await request.arrayBuffer()
      check(bytes.byteLength <= limit)
      const input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      return reply(200, { result: await this.execute(input, AbortSignal.any([request.signal, this.#lifetime.signal])) })
    } catch (error) {
      // No payload, credential, request or upstream error is ever echoed.
      const code = this.c.state.shared ? 'shared-profile' : error instanceof SyncError ? error.message :
        error instanceof ControlError || error instanceof SyntaxError ? 'invalid-input' : 'local-error'
      return reply(400, { error: code })
    }
  }
  async close() {
    this.#lifetime.abort()
    await this.c.close()
    await Promise.allSettled(this.#pending)
  }
}
