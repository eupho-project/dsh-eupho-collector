import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, realpathSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Collector } from './collector.js'
import { enqueue, history } from './events.js'
import { apply } from './index.js'
import { request } from './manage.js'
import { convertTurn } from './convert.js'

const time = Date.parse('2026-01-01T00:00:00Z')
const policy = { sessions: [], projects: [], media: ['file', 'image', 'audio', 'video'], maxBytes: 1024 }
const bytes = Buffer.from('fixture')
const ref = { attachmentId: 'sha256:' + createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, name: 'song.wav' }
const text = text => ({ type: 'text', text })
function log(id = 's') {
  const events = []
  const add = (type, data, meta) => events.push({ type, data, time: time + events.length, seq: events.length, ...meta })
  const queue = (content, source = { kind: 'user', rpcId: 'rpc' }, target = 'next-turn') => {
    const m = { id: `m${events.length}`, role: 'user', content, source }
    add('agent/inbox/spliced', { target, inserted: [m], start: 0 })
    return m
  }
  const admit = m => add('user/message', m, { surfaceOp: 'append' })
  const start = (source, content = [text('hello')]) => {
    const m = queue(content, source)
    add('turn/start', { turn: 1 })
    add('agent/inbox/spliced', { target: 'next-turn', inserted: [], removedCount: 1, start: 0 })
    admit(m)
  }
  const assistant = (value, interrupted) => add('assistant/message', { turn: 1, step: 2, interrupted,
    message: { id: 'output', role: 'assistant', source: { kind: 'model', provider: 'p', model: 'm', replayState: 'SECRET' },
      content: [{ type: 'reasoning', text: 'SECRET' }, text(value), { type: 'tool-call', arguments: 'SECRET' }] }, stream: ['SECRET'] }, { surfaceOp: 'append' })
  const end = (kind = 'completed') => add('turn/end', { turn: 1, reason: { kind } })
  return { add, start, queue, admit, assistant, end, events,
    session: { version: 4, id, cwd: '/SECRET/project', createdAt: time, isSeeded: false }, inheritedEventCount: 0 }
}
const turns = (l, p = policy) => [...history(l, p, { from: 0, to: Infinity })]
function complete() { const l = log(); l.start(); l.assistant('done'); l.end(); return l }

test('only durable visible content, including progress, steer, partial and title; no model request or injected text', () => {
  const l = log()
  const m = l.queue([text('original')])
  l.add('turn/start', { turn: 1 })
  l.admit({ ...m, content: [text('SECRET')] })
  l.add('session/title', { title: 'topic' })
  l.add('tool/result', { message: { content: [text('SECRET')] } })
  l.add('system/message', { message: { content: [text('SECRET')] } })
  l.add('assistant/attempt', { stream: ['SECRET'] })
  l.admit(l.queue([text('SECRET')], { kind: 'memory', form: 'recall' }, 'next-step'))
  l.assistant('progress')
  l.admit(l.queue([text('steer')], { kind: 'user', rpcId: 'steer' }, 'next-step'))
  l.assistant('prefix', true)
  assert.equal(turns(l).length, 0)
  l.end('aborted')
  const [{ doc }] = turns(l)
  assert.equal(JSON.stringify(doc).includes('SECRET'), false)
  assert.deepEqual(doc.conversation, { id: 's', project: 'project', title: 'topic' })
  assert.deepEqual(doc.messages.map(m => m.parts[0].text), ['original', 'progress', 'steer', 'prefix'])
  assert.equal(doc.turn.status, 'interrupted')
  assert.equal(doc.messages.at(-1).interrupted, true)
  assert.deepEqual(doc.messages.at(-1).model, { name: 'm', provider: 'p' })
  assert.deepEqual(convertTurn(doc), doc)
})

test('reject unattributed, scheduled, principal, automatic, child, malformed fork and untrusted goal; skip inherited prefix', () => {
  for (const source of [{ kind: 'schedule' }, { kind: 'automation' }, { kind: 'user' }, { kind: 'user', rpcId: 'r', principal: {} },
    { kind: 'goal', goalId: 'g', revision: 1, round: 1 }]) {
    const l = log(); l.start(source); l.assistant('NO'); l.end()
    assert.deepEqual(turns(l), [])
  }
  const l = complete()
  l.session.origin = 'subagent'
  assert.deepEqual(turns(l), [])
  delete l.session.origin
  l.session.isSeeded = true
  assert.deepEqual(turns(l), [])
  l.inheritedEventCount = l.events.length
  l.add('session/end-seed', { inherited: true }); l.start(); l.assistant('child'); l.end()
  assert.deepEqual(turns(l).map(x => x.doc.messages[1].parts[0].text), ['child'])
  assert.deepEqual(turns(l, { ...policy, projects: ['project'] }), [])
  assert.deepEqual(turns(l, { ...policy, sessions: ['s'] }), [])
  l.start({ kind: 'user', rpcId: 'y', principal: { kind: 'guest' } })
  assert.deepEqual(turns(l), [])
})

test('human goal continuation omits synthetic prompt, owner retry omits empty input', () => {
  const l = log()
  l.start()
  l.add('goal/change', { version: 1, operation: 'create', goal: { phase: 'active', revision: 1, id: 'g' } })
  l.end(); l.start({ kind: 'goal', goalId: 'g', revision: 1, round: 1 }, [text('SECRET')]); l.assistant('continued'); l.end()
  l.start({ kind: 'retry', rpcId: 'x' }, []); l.assistant('retry'); l.end()
  assert.deepEqual(turns(l).map(x => [x.doc.turn.interaction_type, x.doc.messages[0].parts[0].text]),
    [['interactive', 'hello'], ['goal', 'continued'], ['interactive', 'retry']])
  const command = log()
  command.add('command/run', { name: 'goal', args: ' make it', commandId: '1', source: { kind: 'user' } })
  command.add('goal/change', { version: 1, operation: 'create', goal: { phase: 'active', revision: 1, id: 'g' } })
  command.add('command/done', { kind: 'success', commandId: '1' })
  command.start({ kind: 'goal', goalId: 'g', revision: 1, round: 1 }); command.assistant('OK'); command.end()
  assert.equal(turns(command)[0].doc.messages[0].parts[0].text, '/goal make it')
})

test('only admitted attachment handles; files and images stream via DSH; present paths stay unavailable', async () => {
  const l = log()
  l.start(undefined, [text('see'), { type: 'file', attachment: ref },
    { type: 'image', attachment: { ...ref, mediaType: 'image/png', width: 1, height: 1 } }])
  l.add('deliverables/presented', { turn: 1, files: [{ path: '/SECRET/anything' }] }); l.end()
  const [item] = turns(l)
  assert.deepEqual(item.doc.assets.map(a => a.location.type), ['pending', 'pending', 'unavailable'])
  assert.deepEqual(item.doc.messages[0].parts.map(p => p.type), ['text', 'audio', 'image'])
  assert.equal(JSON.stringify(item.doc).includes('SECRET'), false)
  const signal = new AbortController().signal
  let count = 0
  const sync = { async enqueue(doc, open) {
    for (const a of doc.assets) if (a.location.type === 'pending') {
      for await (const chunk of open(a)) { assert.equal(chunk, bytes); count++ }
    }
    return doc
  } }
  const store = { async readImage() { return { data: bytes } }, async *readFileStream(attachment) { assert.equal(attachment, ref); yield bytes } }
  await enqueue(sync, item, store, signal)
  assert.equal(count, 2)
  const missing = await enqueue(sync, item, { ...store, async *readFileStream() { throw Object.assign(Error(), { code: 'ATTACHMENT_NOT_FOUND' }) } }, signal)
  assert.equal(missing.assets[0].location.reason, 'source_missing')
  const [none] = turns(l, { ...policy, media: [] })
  assert.equal(JSON.stringify(none.doc).includes('song.wav'), false)
  assert.ok(none.doc.assets.every(a => a.location.reason === 'excluded_by_policy' && !a.sha256 && !a.size_bytes))
  assert.equal(turns(l, { ...policy, maxBytes: 1 })[0].doc.assets[0].location.reason, 'too_large')
})

test('image-gen single and batch only use successful card refs paired to the exact same-turn call', () => {
  const l = log(); l.start()
  const card = { kind: 'dsh-image-gen', prompt: 'SECRET', savedTo: '/SECRET',
    attachment: { ...ref, mediaType: 'image/png', width: 1, height: 1, path: '/SECRET' } }
  const deliver = (name, meta, { mismatch, failed, wrongSeq, turn = 1 } = {}) => {
    const seq = l.events.length, id = 'call' + seq
    l.add('tool/call', { turn: 1, step: 1, callId: id, name, arguments: 'SECRET' })
    l.add('tool/result', { turn, step: 1, meta, message: { role: 'tool', toolCallId: mismatch ? 'alien' : id,
      isError: failed, content: [text('SECRET')], source: { kind: 'tool', callId: id } } },
    { surfaceOp: 'append', sourceEventSeqs: [wrongSeq ? seq - 1 : seq] })
  }
  deliver('generate_image', card); deliver('edit_image', card)
  deliver('generate_images', { kind: 'dsh-image-gen-batch', images: [card, { kind: 'dsh-image-gen-svg', svg: 'SECRET' }, card] })
  deliver('read_image', card); deliver('generate_image', card, { failed: true }); deliver('generate_image', card, { turn: 2 })
  deliver('generate_image', card, { mismatch: true }); deliver('generate_image', card, { wrongSeq: true })
  deliver('generate_image', { ...card, kind: 'dsh-image-gen-svg', svg: 'SECRET' }); l.end()
  const [item] = turns(l)
  assert.deepEqual(item.doc.messages.slice(1).map(m => m.parts.length), [1, 1, 2])
  assert.ok(item.doc.assets.every(a => a.origin === 'assistant' && a.location.type === 'pending'))
  assert.equal(JSON.stringify([item.doc, ...item.sources.values()]).includes('SECRET'), false)
})

function privateDir(t) {
  const prefix = join(realpathSync('.'), '.fixture-collector-')
  const dir = mkdtempSync(prefix)
  t.after(() => {
    assert.ok(resolve(dir).startsWith(prefix) && realpathSync(dir) === dir)
    rmSync(dir, { recursive: true })
  })
  return dir
}
function host(l) {
  const writes = [], reads = [], drains = []
  const ctx = { profileContext: { home: '/fixture', dir: '/fixture/p' }, workingDirectory: { get: s => s.header.cwd },
    workspaceRegistry: { list: () => [{ path: '/SECRET/project', title: 'project' }] },
    sessionQuery: { listSessions: async () => [{ header: l.session }], readSession: async id => { reads.push(id); return l } } }
  const sync = { status: () => ({ instanceId: 'i', userId: 42, pending: 0, failed: 0, sent: writes.length }),
    hasTurn: (id, t) => writes.some(d => d.conversation.id === id && d.turn.id === t),
    async enqueue(doc) { writes.push(doc); return 'queued' }, async drain(options) { drains.push(options) }, close() {} }
  return { ctx, sync, reads, writes, drains }
}
const enable = async c => { await c.command(['media', 'image,audio,video,file']); await c.command(['enable', '--exclusive-profile']) }

test('live capture needs explicit owner + media consent, never backfills, excludes queued jobs, pauses and locks on guest', async t => {
  const dir = privateDir(t), l = complete(), { ctx, sync, reads, writes, drains } = host(l)
  const c = new Collector(ctx, dir, () => sync)
  t.after(() => c.close())
  const s = { header: l.session, id: l.session.id }
  for (const e of l.events) c.event(s, e)
  await assert.rejects(c.command(['enable', '--exclusive-profile']))
  await assert.rejects(c.command(['export', 's']))
  await enable(c)
  const cut = l.events.length
  l.start(); l.assistant('new'); l.end()
  for (const e of l.events.slice(cut)) c.event(s, e)
  await c.writes
  assert.equal(writes.length, 1)
  assert.equal(writes[0].messages[1].parts[0].text, 'new')
  assert.deepEqual(reads, [])
  await c.command(['exclude', 'project', 'project']); await c.draining
  assert.equal(drains.at(-1).allow({ id: 's', project: 'project' }, [], 0), false)
  await c.command(['pause'])
  assert.equal(drains.at(-1).signal.aborted, true)
  for (const e of l.events) c.event(s, e)
  await c.command(['resume'])
  assert.throws(() => new Collector({ ...ctx, profileContext: { ...ctx.profileContext, home: '/other' } }, dir, () => sync))
  c.event(s, { type: 'user/message', data: { source: { kind: 'user', principal: {} } } })
  await assert.rejects(c.command(['resume']))
  assert.equal(writes.length, 1)
  assert.ok(!readFileSync(join(dir, 'collector.json'), 'utf8').includes('hello'))
})

test('history approval is one-use, exact, bounded, and invalidated by policy changes', async t => {
  const l = complete(), { ctx, sync, writes } = host(l)
  const c = new Collector(ctx, privateDir(t), () => sync)
  t.after(() => c.close())
  await enable(c)
  const preview = () => c.command(['preview', '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z', 's'])
  const p = await preview()
  assert.equal(p.turns, 1)
  assert.deepEqual(p.sessionIds, ['s'])
  assert.equal(writes.length, 0)
  await c.command(['limit', '1'])
  await assert.rejects(c.command(p.confirmWithin5Minutes.split(' ')))
  const next = await preview()
  l.events.at(-2).data.message.content[1] = text('changed')
  l.start(); l.end()
  const confirm = next.confirmWithin5Minutes.split(' ')
  assert.equal((await c.command(confirm)).changedOrSkipped, 1)
  assert.equal(writes.length, 0)
  await assert.rejects(c.command(confirm))
  const full = await c.command(['export', 's'])
  assert.equal(full.turns, 2)
  const receipt = await c.command(full.confirmWithin5Minutes.split(' '))
  assert.match(receipt.notice, /不代表已送达/)
  assert.equal(writes.length, 2)
  assert.equal((await preview()).duplicate, 2)
  assert.equal((await c.command(['preview', '2026-01-01T00:00:01Z', '2026-01-02T00:00:00Z'])).turns, 0)
})

test('project display exclusion prevents history read; account changes and old unbound queues fail closed', async t => {
  const l = complete(), { ctx, sync, reads } = host(l)
  const dir = privateDir(t)
  ctx.workspaceRegistry.list = () => [{ path: l.session.cwd, title: 'Visible title' }]
  const c = new Collector(ctx, dir, () => sync)
  await c.command(['exclude', 'project', 'Visible title'])
  await enable(c)
  assert.equal((await c.command(['export', 's'])).turns, 0)
  assert.deepEqual(reads, [])
  await c.close()
  const other = { ...sync, status: () => ({ ...sync.status(), userId: 123, pending: 5 }) }
  assert.throws(() => new Collector(ctx, dir, () => other), /目标账号/)
  const orphan = new Collector(ctx, privateDir(t), () => other)
  await assert.rejects(enable(orphan), /旧队列/)
  await orphan.close()
})

test('explicit legacy directory keeps optional CLI controls; dispose closes the socket', async t => {
  const dir = privateDir(t), { ctx } = host(complete())
  let cleanup
  const previous = process.env.DSH_EUPHO_DIR
  process.env.DSH_EUPHO_DIR = dir
  try { await apply({ ...ctx, connection: {fetch: {register: () => () => {}}}, on: () => {}, effect: effect => { cleanup = effect() } }) }
  finally {
    if (previous === undefined) delete process.env.DSH_EUPHO_DIR
    else process.env.DSH_EUPHO_DIR = previous
  }
  try {
    assert.equal((await request(dir, ['status'])).result.state, '未启用')
    assert.match((await request(dir, ['export', 's'])).error, /未启用/)
    assert.deepEqual((await request(dir, ['media', 'file'])).result.media, ['file'])
  } finally { await cleanup() }
  await assert.rejects(request(dir, ['status']))
})

test('direct assistant file attachment is eligible; a path by itself cannot be opened', () => {
  const l = log()
  l.start()
  l.add('assistant/message', {turn:1, message: {role:'assistant', source:{kind:'model',model:'demo'},
    content:[{type:'file',attachment:{...ref, name:'result.pdf'}},{type:'file',path:'/SECRET/path'}]}}, {surfaceOp:'append'})
  l.end()
  const [{doc, sources}] = turns(l)
  assert.deepEqual(doc.assets.map(a => [a.origin,a.location.type]), [['assistant','pending'],['assistant','unavailable']])
  assert.equal(sources.size,1)
  assert.equal(JSON.stringify(doc).includes('SECRET'),false)
})

test('an unrepresentable project title cannot bypass exclusions via the directory basename', async t => {
  const l = complete(), { ctx, sync, writes, reads } = host(l)
  ctx.workspaceRegistry.list = () => [{ path: l.session.cwd, title: 'lim:it/private' }]
  const c = new Collector(ctx, privateDir(t), () => sync)
  t.after(() => c.close())
  await c.command(['exclude', 'project', 'lim:it/private'])
  await enable(c)
  assert.equal((await c.command(['export', 's'])).turns, 0)
  assert.deepEqual(reads, [])
  const session = { header: l.session, id: l.session.id }
  for (const e of l.events) c.event(session, e)
  await c.writes
  assert.equal(writes.length, 0)
})

test('inactive status shows only the bound server and account, not device or token', async t => {
  const { writeFileSync } = await import('node:fs')
  const { uuid7 } = await import('./transport.js')
  const { ctx } = host(complete())
  const dir = privateDir(t)
  const c = new Collector(ctx, dir, () => assert.fail('should not open queue'))
  t.after(() => c.close())
  assert.equal(c.status().login, '尚未登录')
  const login = { url: 'https://example.invalid', instanceId: uuid7(), userId: 123 }
  writeFileSync(join(dir,'binding.json'),JSON.stringify({...login, deviceId: uuid7()}),{mode:0o600})
  assert.deepEqual(c.status().login, login)
  assert.equal(c.status().state, '未启用')
})
