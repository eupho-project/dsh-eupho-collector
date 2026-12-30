import { createHash, randomBytes } from 'node:crypto'
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readBinding } from './sync.js'
import { KINDS } from './convert.js'
import { allowed, enqueue, foreign, history, main, project, TurnFold } from './events.js'

const MiB = 1024 ** 2
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const printable = s => typeof s === 'string' && s.trim().length > 0 && !/[\x00-\x1f\x7f]/.test(s) && s.length <= 1024
const list = a => Array.isArray(a) && a.every(printable)
export class ControlError extends Error {}
function requireThat(test, message = '参数错误。请用 help 查看命令。') {
  if (!test) throw new ControlError(message)
}
function load(path, owner) {
  let file
  try { file = lstatSync(path) } catch (err) {
    if (err.code !== 'ENOENT') throw err
    return { version: 1, owner, active: false, sessions: [], projects: [], media: [], maxBytes: 64 * MiB }
  }
  requireThat(file.isFile() && file.uid === process.getuid() && !(file.mode & 0o077), '管理状态权限不安全。')
  const state = JSON.parse(readFileSync(path, 'utf8'))
  requireThat(state.version === 1 && state.owner === owner && typeof state.active === 'boolean' &&
    (!state.active || (state.binding && state.mediaChosen === true && !state.shared)) && list(state.sessions) && list(state.projects) && list(state.media) &&
    state.media.every(k => KINDS.includes(k)) && Number.isSafeInteger(state.maxBytes) && state.maxBytes > 0 &&
    state.maxBytes <= 512 * MiB, '状态损坏或不是同一专属 profile，已拒绝启动。')
  return state
}
function date(value) {
  requireThat(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 19) === value.slice(0, 19), '时间必须使用明确 UTC，例如 2026-01-01T00:00:00Z。')
  return Date.parse(value)
}

export class Collector {
  constructor(ctx, dir, factory) {
    this.ctx = ctx
    this.factory = factory
    const { home, dir: profile } = ctx.profileContext
    requireThat(home && profile && process.getuid !== undefined, '只支持独立的本地 Unix profile。')
    this.dir = dir
    this.path = join(dir, 'collector.json')
    this.state = load(this.path, hash([home, profile, process.getuid()]))
    this.folds = new WeakMap()
    this.generation = new AbortController()
    this.writes = Promise.resolve()
    this.failures = 0
    if (this.state.active) this.connect()
  }
  connect() {
    requireThat(!this.state.shared, '发现非所有者输入；请改用全新的专属 DSH 主目录、profile 和绑定目录。')
    if (this.sync) return this.binding
    const sync = this.factory()
    try {
      const { pending, sent, failed, instanceId, userId } = sync.status()
      requireThat(instanceId && userId, '请先进行本机登录。')
      const binding = this.state.binding
      requireThat(binding ? binding.userId === userId && binding.instanceId === instanceId : !(pending || sent || failed),
        '目标账号或实例不符，或存在未绑定的旧队列。请使用独立目录。')
      this.sync = sync
      this.binding = { instanceId, userId }
      return this.binding
    } catch (err) { sync.close(); throw err }
  }
  permits(conversation, kinds, max = 0) {
    return allowed(this.state, conversation, kinds) && max <= this.state.maxBytes
  }
  status() {
    const { active, binding, sessions, projects, media, mediaChosen, maxBytes, enabledAt } = this.state
    const out = { state: this.state.shared ? '已锁定：非专属 profile' : active ? '采集中' : binding ? '已暂停' : '未启用',
      sending: active ? '自动发送' : '已停止', enabledAt, binding, excludedSessions: sessions, excludedProjects: projects,
      media: mediaChosen ? media : '未选择，请先执行 media', maxMiB: maxBytes / MiB, localErrors: this.failures }
    if (!binding) {
      try {
        const { url, instanceId, userId } = readBinding(this.dir)
        out.login = { url, instanceId, userId }
      } catch (err) {
        out.login = err.code === 'ENOENT' ? '尚未登录' : '绑定信息不可读，请检查登录目录'
      }
    }
    if (this.sync) {
      const { pending, sent, failed, lastError, held, blocked } = this.sync.status((...args) => this.permits(...args))
      if (blocked) out.sending = '发送已锁定，请检查登录及目标，处理后重启插件'
      out.queue = { pending, sent, failed, held, blocked, lastError }
    } else if (binding) out.queue = '暂停中，尚未打开队列'
    return out
  }
  savePolicy({ media, maxMiB, excludedSessions, excludedProjects }) {
    requireThat(!this.closed && list(media) && media.every(k => KINDS.includes(k)) &&
      list(excludedSessions) && list(excludedProjects) && Number.isInteger(maxMiB) && maxMiB >= 1 && maxMiB <= 512)
    return this.change({ media: [...new Set(media)], mediaChosen: true, maxBytes: maxMiB * MiB,
      sessions: [...new Set(excludedSessions)], projects: [...new Set(excludedProjects)] })
  }
  change(update) {
    const next = { ...this.state, ...update }
    const temp = this.path + '.' + randomBytes(8).toString('hex')
    writeFileSync(temp, JSON.stringify(next), { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, this.path)
    this.state = next
    this.preview = undefined
    this.generation.abort()
    this.generation = new AbortController()
    this.folds = new WeakMap()
    this.drain()
    return this.status()
  }
  policy() {
    // Keep paths inside this process. The wire document carries only a display name.
    const projects = this.ctx.workspaceRegistry.list()
    return { ...this.state, workspaces: new Map(projects.map(w => [w.path, w.title])) }
  }
  lock() {
    this.generation.abort()
    this.state = { ...this.state, active: false, shared: true }
    this.change({})
  }
  event(session, event) {
    if (!this.state.active || this.closed || !main(session.header)) return
    try {
      if (foreign(event)) return this.lock()
      if (this.state.sessions.includes(session.id)) return
      let fold = this.folds.get(session)
      if (!fold || ['turn/start', 'turn/end', 'working-directory/change'].includes(event.type)) {
        const policy = this.policy(), cwd = this.ctx.workingDirectory.get(session)
        if (!fold || fold.project !== project(cwd, policy.workspaces)) {
          fold = new TurnFold(session.header, policy, cwd)
          this.folds.set(session, fold)
        } else fold.policy = policy
      }
      const item = fold.accept(event)
      if (item) this.submit(item, this.generation.signal).catch(() => {})
    } catch { this.failures++; this.folds.delete(session) }
  }
  submit(item, signal) {
    const task = this.writes.then(async () => {
      signal.throwIfAborted()
      const { doc } = item
      if (this.sync.hasTurn(doc.conversation.id, doc.turn.id)) return 'duplicate'
      const result = await enqueue(this.sync, item, this.ctx.attachments, signal)
      this.drain()
      return result
    })
    this.writes = task.catch(() => { if (!signal.aborted) this.failures++ })
    return task
  }
  drain() {
    if (this.closed || !this.state.active) return
    if (this.draining) { this.again = true; return }
    const signal = this.generation.signal
    const allow = (...args) => !signal.aborted && this.state.active && this.permits(...args)
    this.draining = Promise.resolve().then(() => this.sync.drain({ signal, allow }))
      .catch(() => { if (!signal.aborted) this.failures++ })
      .finally(() => {
        this.draining = undefined
        if (this.again) { this.again = false; this.drain() }
      })
  }
  async close() {
    this.closed = true
    this.generation.abort()
    this.preview = undefined
    await this.releaseQueue()
  }
  async releaseQueue() {
    requireThat(this.closed || !this.state.active)
    await Promise.allSettled([this.writes, this.draining, this.scanning])
    this.sync?.close()
    this.sync = undefined
    this.binding = undefined
  }
  async command([action, a, b, c, ...extra]) {
    requireThat(!this.closed && !extra.length)
    if (action === 'status' && !a) return this.status()
    if (action === 'enable' && a === '--exclusive-profile' && !b) {
      requireThat(!this.state.binding, '已绑定；如已暂停，请使用 resume。')
      requireThat(this.state.mediaChosen, '请先显式选择附件类别：media image,audio,video,file，或 media none（仅占位）。')
      return this.change({ active: true, binding: this.connect(), enabledAt: new Date().toISOString() })
    }
    if (action === 'pause' && !a) return this.change({ active: false })
    if (action === 'resume' && !a) {
      requireThat(this.state.binding && !this.state.active, '请先明确启用，或确认当前处于暂停状态。')
      this.connect()
      return this.change({ active: true })
    }
    if (['exclude', 'include'].includes(action) && !c && ['session', 'project'].includes(a) && printable(b)) {
      const key = a + 's', set = new Set(this.state[key])
      if (action === 'exclude') set.add(b)
      else set.delete(b)
      return this.change({ [key]: [...set] })
    }
    if (action === 'media' && a && !b) {
      const media = a === 'none' ? [] : [...new Set(a.split(','))]
      requireThat(media.every(k => KINDS.includes(k)))
      return this.change({ media, mediaChosen: true })
    }
    if (action === 'limit' && !b) {
      requireThat(/^\d+$/.test(a) && +a >= 1 && +a <= 512)
      return this.change({ maxBytes: +a * MiB })
    }
    requireThat(this.state.active, '未启用或已暂停，拒绝读取历史。')
    requireThat(!this.scanning, '历史任务进行中，请稍后再试。')
    let range, confirmed
    if (action === 'retry' && !a) {
      await this.sync.retryPending()
      this.drain()
      return this.status()
    }
    if (action === 'preview') {
      range = { from: date(a), to: date(b), session: c }
      requireThat(range.from < range.to && (!c || printable(c)))
    } else if (action === 'export' && printable(a) && !b) {
      range = { from: 0, to: Date.now() + 1, session: a }
    } else if (action === 'confirm' && a && !b) {
      confirmed = this.preview
      requireThat(confirmed && confirmed.code === a && Date.now() < confirmed.expires, '预览不存在、已变化或已过期，请重新预览。')
      range = confirmed.range
    } else throw new ControlError('参数错误。请用 help 查看命令。')
    this.preview = undefined
    this.scanning = this.scan(range, confirmed, this.generation.signal)
    try { return await this.scanning } finally { this.scanning = undefined }
  }
  async scan(range, confirmed, signal) {
    const query = this.ctx.sessionQuery, state = this.policy()
    const result = { from: new Date(range.from).toISOString(), toExclusive: new Date(range.to).toISOString(),
      session: range.session, sessions: 0, turns: 0, attachments: 0, bytes: 0, unavailable: 0, duplicate: 0, unreadable: 0 }
    const candidates = new Set()
    const ids = confirmed ? confirmed.ids : (await query.listSessions(signal)).filter(({ header }) =>
      main(header) && allowed(state, { id: header.id, project: project(header.cwd, state.workspaces) }) &&
      (!range.session || header.id === range.session) &&
      header.createdAt < range.to).map(({ header }) => header.id)
    const selected = []
    for (const id of ids) {
      signal.throwIfAborted()
      let snapshot
      try { snapshot = await query.readSession(id) } catch { result.unreadable++; continue }
      signal.throwIfAborted()
      requireThat(snapshot.session.id === id, '会话身份不一致，已停止。')
      if (snapshot.events.some(foreign)) {
        this.lock()
        throw new ControlError('发现非所有者输入；已锁定采集，请改用专属环境。')
      }
      let found = false
      for (const item of history(snapshot, state, range)) {
        signal.throwIfAborted()
        const { doc } = item
        if (this.sync.hasTurn(id, doc.turn.id)) { result.duplicate++; continue }
        const key = hash(doc)
        if (confirmed && !confirmed.candidates.has(key)) continue
        if (confirmed) await this.submit(item, signal)
        candidates.add(key)
        found = true
        result.turns++
        for (const a of doc.assets) {
          if (a.location.type === 'pending') { result.attachments++; result.bytes += a.size_bytes }
          else result.unavailable++
        }
      }
      if (found) selected.push(id)
    }
    signal.throwIfAborted()
    result.sessions = selected.length
    result.sessionIds = selected
    if (confirmed) {
      result.changedOrSkipped = confirmed.candidates.size - candidates.size
      result.notice = '仅确认本地入队，不代表已送达。请用 status 检查发送状态。'
    } else if (candidates.size) {
      const code = randomBytes(8).toString('hex')
      this.preview = { range, code, ids: selected, candidates, expires: Date.now() + 5 * 60_000 }
      result.confirmWithin5Minutes = `confirm ${code}`
      result.destination = this.state.binding
    }
    return result
  }
}
