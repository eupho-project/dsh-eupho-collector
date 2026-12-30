// One directory = one profile + one immutable server/account binding. No local HTTP server.
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isAbsolute, join, resolve } from 'node:path'
import { lstatSync, mkdirSync, realpathSync, readFileSync, writeFileSync } from 'node:fs'
import { Transport, SyncError, uuid, uuid7, server } from './transport.js'
import { convertTurn } from './convert.js'

const sha = data => createHash('sha256').update(data).digest('hex')
const chunkSize = 256 * 1024
export function directory(dir) {
  if (!dir || !isAbsolute(dir)) throw new SyncError('expected-private-directory')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = lstatSync(dir)
  if (st.uid !== process.getuid() || !st.isDirectory() || (st.mode & 0o077) || realpathSync(dir) !== resolve(dir)) {
    throw new SyncError('insecure-directory')
  }
  return dir
}
export function readBinding(dir) {
  const binding = JSON.parse(readFileSync(join(directory(dir), 'binding.json'), 'utf8'))
  if ((binding.auth !== undefined && binding.auth !== 'dsh') || !uuid.test(binding.instanceId) || !Number.isSafeInteger(binding.userId) || binding.userId <= 0 ||
      !uuid.test(binding.deviceId) || server(binding.url) !== binding.url) throw new SyncError('invalid-binding')
  return binding
}
export function installation(dir) {
  const path = join(directory(dir), 'device.id')
  try { writeFileSync(path, uuid7(), { mode: 0o600, flag: 'wx' }) }
  catch (e) { if (e.code !== 'EEXIST') throw e }
  const id = readFileSync(path, 'utf8')
  if (!uuid.test(id)) throw new SyncError('invalid-device')
  return id
}
export const secretKey = b => ['application', 'dsh-eupho-collector', 'binding',
  sha(JSON.stringify([b.url, b.instanceId, b.userId, b.deviceId]))]
async function getToken(binding) {
  try {
    const { stdout } = await promisify(execFile)('secret-tool', ['lookup', ...secretKey(binding)], {
      timeout: 15000, maxBuffer: 32768,
    })
    if (stdout.trim()) return stdout.trim()
  } catch { /* Never propagate command output. */ }
  throw new SyncError('credential-unavailable')
}

const schema = `
  PRAGMA journal_mode=WAL;
  PRAGMA foreign_keys=ON;
  PRAGMA synchronous=FULL;
  PRAGMA secure_delete=ON;
  PRAGMA busy_timeout=5000;
  CREATE TABLE IF NOT EXISTS identity (slot INTEGER PRIMARY KEY CHECK(slot=1), binding TEXT, source TEXT);
  CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY, turn_key TEXT UNIQUE, state TEXT NOT NULL, policy TEXT, tries INTEGER DEFAULT 0,
    next_at INTEGER DEFAULT 0, error TEXT
  );
  CREATE INDEX IF NOT EXISTS due ON jobs(state, next_at);
  CREATE TABLE IF NOT EXISTS objects (id TEXT PRIMARY KEY, reuse_key TEXT UNIQUE, metadata TEXT, sent INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS chunks (
    object TEXT REFERENCES objects, seq INTEGER, data BLOB NOT NULL, PRIMARY KEY(object, seq)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS needs (
    job TEXT REFERENCES jobs, object TEXT REFERENCES objects, PRIMARY KEY(job, object)
  );`

export class Sync {
  #db
  #tail = Promise.resolve()
  #running
  #token
  #target
  #readToken
  #http
  #blocked = null
  constructor({ dir, url, instanceId, userId, token, fetcher, readToken }) {
    const id = installation(dir)
    const binding = url ? { url: server(url), instanceId, userId, deviceId: id } : readBinding(dir)
    if (binding.deviceId !== id || !uuid.test(binding.instanceId) || !Number.isSafeInteger(binding.userId) || binding.userId < 1) {
      throw new SyncError('invalid-target')
    }
    this.#token = token
    this.#readToken = binding.auth === 'dsh' ? readToken : getToken
    if (!this.#readToken) throw new SyncError('credentials-unavailable')
    this.#http = new Transport(binding.url, fetcher)
    this.#target = binding
    this.#db = new DatabaseSync(join(dir, 'queue.sqlite'))
    try {
      this.#db.exec(schema)
      const key = JSON.stringify([binding.url, binding.instanceId, binding.userId, id])
      this.#run('INSERT OR IGNORE INTO identity VALUES (1, ?, ?)', key, uuid7())
      const row = this.#get('SELECT * FROM identity')
      if (row.binding !== key) throw new SyncError('directory-bound-elsewhere')
      this.source = row.source
    } catch (e) { this.#db.close(); throw e }
  }
  #get(sql, ...args) { return this.#db.prepare(sql).get(...args) }
  #run(sql, ...args) { return this.#db.prepare(sql).run(...args) }
  #serial(fn) {
    const result = this.#tail.then(fn)
    this.#tail = result.catch(() => {})
    return result
  }
  #atomic(fn) {
    this.#db.exec('BEGIN IMMEDIATE')
    try { fn(); this.#db.exec('COMMIT') }
    catch (e) { this.#db.exec('ROLLBACK'); throw e }
  }
  #meta(id, type, started_at, media_type, file_name, sha256, file_size_bytes, ended_at = null) {
    return {
      id, type, source_type: 'ai_assistant', source_id: this.source, capture_device_id: this.#target.deviceId,
      started_at, ended_at, timezone: null, file_name, media_type, format: type === 'ai_conversation' ? 'acf.turn.v1' : null,
      file_size_bytes, sha256, capture_note: null,
    }
  }
  async #store(meta, key, stream) {
    this.#run('INSERT INTO objects(id,reuse_key,metadata) VALUES(?,?,?)', meta.id, key, JSON.stringify(meta))
    const hash = createHash('sha256')
    let bytes = 0, seq = 0
    const add = this.#db.prepare('INSERT INTO chunks VALUES(?,?,?)')
    for await (const block of stream) {
      if (!(block instanceof Uint8Array) || (bytes += block.byteLength) > meta.file_size_bytes) throw new SyncError('invalid-size')
      hash.update(block)
      for (let i = 0; i < block.length; i += chunkSize) add.run(meta.id, seq++, block.subarray(i, i + chunkSize))
    }
    if (hash.digest('hex') !== meta.sha256 || bytes !== meta.file_size_bytes) throw new SyncError('invalid-content')
  }
  hasTurn(conversationId, turnId) {
    const key = sha(JSON.stringify(['dsh', conversationId, turnId]))
    return Boolean(this.#get('SELECT 1 FROM jobs WHERE turn_key=?', key))
  }
  enqueue(input, openAsset) {
    const doc = convertTurn(input)
    if (!doc) throw new SyncError('not-collectable')
    const key = sha(JSON.stringify([doc.platform, doc.conversation.id, doc.turn.id]))
    return this.#serial(async () => {
      const db = this.#db
      db.exec('BEGIN IMMEDIATE')
      try {
        if (this.#get('SELECT 1 FROM jobs WHERE turn_key=?', key)) {
          db.exec('ROLLBACK')
          return 'duplicate'
        }
        const job = uuid7(), kinds = new Set(), needs = new Set()
        let maxAssetBytes = 0
        const references = new Map()
        for (const m of doc.messages) for (const p of m.parts) {
          if (!p.asset_id) continue
          if (!references.has(p.asset_id)) references.set(p.asset_id, { time: m.created_at, types: new Set() })
          references.get(p.asset_id).types.add(p.type)
        }
        for (const a of doc.assets) {
          if (a.location.type === 'unavailable') continue
          maxAssetBytes = Math.max(maxAssetBytes, a.size_bytes)
          const { time, types } = references.get(a.id)
          for (const t of types) kinds.add(t)
          const reuse = sha(JSON.stringify([a.origin, a.quality, a.media_type, a.size_bytes, a.sha256]))
          // A held turn must never leak its filename or timestamp via a different, allowed turn.
          // Cross-turn reuse starts only once the target confirmed receipt.
          const staged = `${reuse}:${key}`
          const existing = this.#get('SELECT id FROM objects WHERE reuse_key IN (?,?) ORDER BY sent DESC LIMIT 1', reuse, staged)
          const id = existing?.id ?? uuid7()
          if (!existing) {
            const type = a.origin === 'user' ? 'ai_attachment' : 'ai_generated_asset'
            const meta = this.#meta(id, type, time, a.media_type, a.name ?? null, a.sha256, a.size_bytes)
            await this.#store(meta, staged, await openAsset(a))
          }
          needs.add(id)
          a.location = { type: 'eupho_raw_data', raw_data_id: id }
        }
        const body = Buffer.from(JSON.stringify(doc))
        if (body.length > 4 * 1024 * 1024) throw new SyncError('turn-too-large')
        const end = new Date(Date.parse(doc.turn.ended_at) + 1).toISOString()
        await this.#store(this.#meta(job, 'ai_conversation', doc.turn.started_at, 'application/json', 'conversation.json',
          sha(body), body.length, end), null, [body])
        const { id, project } = doc.conversation
        this.#run("INSERT INTO jobs(id,turn_key,state,policy) VALUES(?,?,'pending',?)", job, key,
          JSON.stringify({ conversation: { id, project }, mediaKinds: [...kinds], maxAssetBytes }))
        for (const object of needs) this.#run('INSERT INTO needs VALUES(?,?)', job, object)
        db.exec('COMMIT')
        return 'queued'
      } catch (e) { db.exec('ROLLBACK'); throw e }
    })
  }
  *#chunks(id) {
    const read = this.#db.prepare('SELECT data FROM chunks WHERE object=? AND seq=?')
    for (let i = 0; ; i++) {
      const next = read.get(id, i)
      if (!next) return
      yield next.data
    }
  }
  async #send(id, token, signal) {
    const obj = this.#get('SELECT metadata,sent FROM objects WHERE id=?', id)
    if (obj.sent) return
    await this.#http.upload(JSON.parse(obj.metadata), this.#chunks(id), token, signal)
    await this.#serial(() => this.#atomic(() => {
      this.#run('UPDATE objects SET sent=1,metadata=NULL WHERE id=?', id)
      // Another already sealed turn may have committed equivalent bytes first.
      this.#run('UPDATE OR IGNORE objects SET reuse_key=substr(reuse_key,1,64) WHERE id=? AND reuse_key IS NOT NULL', id)
      this.#run('DELETE FROM chunks WHERE object=?', id)
      if (this.#get('SELECT 1 FROM jobs WHERE id=?', id)) {
        this.#run("UPDATE jobs SET state='sent',policy=NULL,error=NULL WHERE id=?", id)
        this.#run('DELETE FROM needs WHERE job=?', id)
      }
    }))
  }
  // Only accelerate pending network retries. Never reopen conflicts or an auth lock.
  retryPending() {
    return this.#serial(() => {
      if (this.#blocked) throw new SyncError(this.#blocked)
      this.#run("UPDATE jobs SET next_at=0 WHERE state='pending' AND next_at>0")
    })
  }
  drain(options = {}) {
    if (!this.#running) this.#running = this.#drain(options).finally(() => { this.#running = null })
    return this.#running
  }
  async #drain({ signal, allow = () => true } = {}) {
    if (this.#blocked || signal?.aborted) return this.status()
    const due = await this.#serial(() => this.#db.prepare(
      "SELECT id,policy,tries FROM jobs WHERE state='pending' AND next_at<=? ORDER BY rowid").all(Date.now()))
    for (const job of due) {
      const { conversation, mediaKinds, maxAssetBytes } = JSON.parse(job.policy)
      if (signal?.aborted) break
      if (!allow(conversation, mediaKinds, maxAssetBytes)) continue
      try {
        const token = this.#token ?? await this.#readToken(this.#target)
        await this.#http.check({ ...this.#target, token }, signal)
        const needs = this.#db.prepare('SELECT object FROM needs WHERE job=?').all(job.id)
        for (const id of [...needs.map(x => x.object), job.id]) {
          if (signal?.aborted || !allow(conversation, mediaKinds, maxAssetBytes)) return this.status()
          await this.#send(id, token, signal)
        }
      } catch (e) {
        if (signal?.aborted) break
        const error = e instanceof SyncError ? e : new SyncError('local-error')
        const blocked = !error.retryable && !['http-409', 'http-413', 'http-422'].includes(error.message)
        const delay = Math.min(3600000, 1000 * 2 ** Math.min(job.tries, 12))
        const state = error.retryable || blocked ? 'pending' : 'failed'
        await this.#serial(() => this.#run('UPDATE jobs SET state=?,error=?,tries=tries+1,next_at=? WHERE id=?',
          state, error.message, blocked ? 0 : Date.now() + delay, job.id))
        if (blocked) { this.#blocked = error.message; break }
        if (error.retryable) break
      }
    }
    return this.status()
  }
  status(allow) {
    const { instanceId, userId } = this.#target
    const counts = { pending: 0, sent: 0, failed: 0, held: 0, blocked: Boolean(this.#blocked) }
    if (allow) {
      for (const row of this.#db.prepare("SELECT policy FROM jobs WHERE state='pending'").iterate()) {
        const { conversation, mediaKinds, maxAssetBytes } = JSON.parse(row.policy)
        if (!allow(conversation, mediaKinds, maxAssetBytes)) counts.held++
      }
    }
    for (const row of this.#db.prepare('SELECT state,count(*) n FROM jobs GROUP BY state').all()) counts[row.state] = row.n
    const lastError = this.#blocked ?? this.#get('SELECT error FROM jobs WHERE error IS NOT NULL ORDER BY rowid DESC LIMIT 1')?.error ?? null
    return { ...counts, instanceId, userId, lastError }
  }
  close() { this.#db.close() }
}
