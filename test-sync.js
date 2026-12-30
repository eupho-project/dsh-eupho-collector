import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { createHash } from 'node:crypto'
import { Sync } from './sync.js'
import { Transport, uuid7, uuid } from './transport.js'

const hash = data => createHash('sha256').update(data).digest('hex')
const bytes = Buffer.alloc(670000, 42)
const time = '2026-01-01T00:00:00.000Z'
function turn(id = 't') {
  return { conversation: { id: 's', project: 'p' }, turn: { id, started_at: time, ended_at: time,
    interaction_type: 'interactive', status: 'interrupted' }, messages: [
    { id: id+'-msg', role: 'user', created_at: time, parts: [{ type:'text', text: '示例' }, { type: 'audio', asset_id:'a' }] },
  ], assets: [{ id: 'a', origin: 'user', quality: 'original', name:'song.wav', media_type:'audio/wav',
    size_bytes: bytes.length, sha256: hash(bytes), location: { type: 'pending' } }] }
}
function fixture(t) {
  const root = realpathSync(tmpdir())
  const dir = mkdtempSync(join(root, 'acf-test-'))
  const requests = [], puts = [], contents = new Map()
  const instanceId = uuid7(), token = uuid7(), url = 'https://unit.invalid'
  const state = { id: 7, instanceId, mode:'normal' }
  const fetcher = async (target, options) => {
    assert.equal(options.redirect, 'manual')
    requests.push(target)
    if (target === url+'/info') {
      assert.ok(!options.headers.authorization)
      return Response.json({ instance_id: state.instanceId, server_version:'0.20.0', mode:state.mode, api_versions:['dev0-3'] })
    }
    if (state.unauthorized) return new Response(null,{status:401})
    assert.equal(options.headers.authorization, 'Bearer '+token)
    if (target.endsWith('/users/me')) return Response.json({ id: state.id })
    assert.equal(options.method, 'PUT')
    const chunks = []
    for await (const chunk of options.body) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    assert.equal(+options.headers['content-length'], body.byteLength)
    const form = await new Response(body,{headers: options.headers}).formData()
    assert.deepEqual([...form.keys()],['metadata','file'])
    const meta = JSON.parse(form.get('metadata'))
    const raw = Buffer.from(await form.get('file').arrayBuffer())
    assert.equal(Object.keys(meta).length,14)
    assert.ok(uuid.test(meta.id))
    assert.equal(target, url+'/api/dev0-3/raw-data/'+meta.id)
    assert.equal(meta.sha256, hash(raw))
    assert.equal(meta.file_size_bytes, raw.length)
    const old = contents.get(meta.id)
    if (old) { assert.deepEqual(old.meta,meta); assert.deepEqual(old.raw,raw) }
    puts.push(meta); contents.set(meta.id,{meta,raw})
    if (state.lost) { state.lost = false; throw Error('lost response') }
    if (state.reject) return new Response(null,{status:state.reject})
    return Response.json({id:meta.id, file_size_bytes:raw.length, sha256: state.bad ? 'x' : meta.sha256,
      uploaded_at:time},{status:old?200:201})
  }
  const config = {dir,instanceId,userId:7,url,token,fetcher}
  const f = { sync:new Sync(config), config, requests, puts, contents, state }
  t.after(() => {
    f.sync.close()
    const real = realpathSync(dir)
    assert.ok(real === dir && dirname(real) === root && basename(real).startsWith('acf-test-'))
    for (const file of readdirSync(real)) assert.equal(readFileSync(join(real,file)).includes(token),false)
    rmSync(real,{recursive:true})
  })
  return f
}

test('concurrent capture, dedup, policy, verified receipt and cross-turn reuse', async t => {
  const { sync, requests, puts, contents } = fixture(t)
  const open = () => [bytes]
  assert.deepEqual(await Promise.all([sync.enqueue(turn(),open),sync.enqueue(turn(),open)]),['queued','duplicate'])
  assert.ok(sync.hasTurn('s','t'))
  await sync.drain({allow:(c,k,n) => { assert.equal(c.project,'p'); assert.deepEqual(k,['audio']); assert.equal(n,bytes.length); return false }})
  assert.equal(requests.length,0)
  assert.equal((await sync.drain()).sent,1)
  await sync.enqueue(turn('new'), () => assert.fail('must not reopen'))
  assert.equal((await sync.drain()).sent,2)
  assert.deepEqual(puts.map(x => x.type),['ai_attachment','ai_conversation','ai_conversation'])
  for (const meta of puts.slice(1)) {
    const doc = JSON.parse(contents.get(meta.id).raw)
    assert.equal(meta.format,'acf.turn.v1')
    assert.equal(doc.assets[0].location.raw_data_id,puts[0].id)
    assert.equal(Date.parse(meta.ended_at)-Date.parse(meta.started_at),1)
  }
})

test('bad bytes roll back without leaving partial turns', async t => {
  const {sync} = fixture(t)
  await assert.rejects(sync.enqueue(turn(), () => [Buffer.alloc(bytes.length)]),/invalid-content/)
  assert.equal(sync.hasTurn('s','t'),false)
  await sync.enqueue(turn(), () => [bytes]); assert.equal((await sync.drain()).sent,1)
})

test('timeout after successful write survives restart and replays exact bytes with same ID', async t => {
  const f = fixture(t)
  f.state.lost=true
  await f.sync.enqueue(turn(), () => [bytes]); assert.equal((await f.sync.drain()).pending,1)
  f.sync.close()
  f.sync = new Sync(f.config)
  const future = Date.now()+60000
  t.mock.method(Date,'now',() => future)
  assert.equal((await f.sync.drain()).sent,1)
  assert.equal(f.puts.length,3)
  assert.deepEqual(f.puts[0],f.puts[1])
  assert.equal(f.contents.size,2)
})

for (const [field,value,reason,count] of [
  ['mode','mock','instance-mismatch',1],['instanceId',uuid7(),'instance-mismatch',1],['id',8,'account-mismatch',2],
  ['unauthorized',true,'http-401',2],['bad',true,'receipt-mismatch',3],['reject',409,'http-409',3],
]) test('fail closed: '+field, async t => {
  const f = fixture(t)
  f.state[field] = value
  await f.sync.enqueue(turn(),()=>[bytes]); assert.equal((await f.sync.drain()).lastError,reason)
  assert.equal((await f.sync.drain()).sent,0)
  assert.equal(f.requests.length,count)
  assert.throws(()=>new Sync({...f.config,userId:42}),/directory-bound-elsewhere/)
})

test('refuse insecure endpoints and never follow redirects', async () => {
  for (const u of ['http://unit.invalid','https://unit.invalid/path','https://x@y.invalid']) assert.throws(()=>new Transport(u))
  const tr = new Transport('https://unit.invalid', async () => Response.redirect('https://elsewhere.invalid'))
  await assert.rejects(tr.info(),/302/)
})

test('tighter policy holds entire queued turn; pause is reversible without leaking a request', async t => {
  const { sync, requests } = fixture(t)
  await sync.enqueue(turn(), () => [bytes])
  const allow = (conversation, kinds, max) => conversation.id === 's' && kinds.includes('audio') && max < 2
  assert.equal(sync.status(allow).held, 1)
  await sync.drain({ allow })
  await sync.drain({ signal: AbortSignal.abort() })
  assert.equal(requests.length, 0)
  assert.equal((await sync.drain()).sent, 1)
  assert.equal(sync.status(allow).held, 0)
})

test('after verified attachment receipt, never replay it when the conversation PUT is interrupted', async t => {
  const f = fixture(t)
  await f.sync.enqueue(turn(), () => [bytes])
  const status = await f.sync.drain({ allow: () => f.puts.length === 0 })
  assert.equal(status.pending,1)
  assert.equal(f.puts.length,1)
  f.sync.close()
  f.sync = new Sync(f.config)
  f.state.lost = true
  assert.equal((await f.sync.drain()).pending,1)
  const future = Date.now() + 60000
  t.mock.method(Date,'now',() => future)
  assert.equal((await f.sync.drain()).sent,1)
  assert.deepEqual(f.puts.map(x => x.type),['ai_attachment','ai_conversation','ai_conversation'])
  assert.deepEqual(f.puts[1], f.puts[2])
})

test('equal content must not export the filename or event time of a held project', async t => {
  const { sync, puts, contents } = fixture(t)
  const hidden = turn('hidden')
  hidden.conversation.project = 'excluded'
  hidden.assets[0].name = 'secret.wav'
  const allowed = turn('visible')
  allowed.turn.started_at = allowed.turn.ended_at = allowed.messages[0].created_at = '2026-01-02T00:00:00.000Z'
  for (const input of [hidden, allowed]) await sync.enqueue(input, () => [bytes])
  await sync.drain({ allow: c => c.project !== 'excluded' })
  assert.equal(puts.length, 2)
  assert.equal(puts[0].file_name, 'song.wav')
  assert.equal(puts[0].started_at, allowed.turn.started_at)
  assert.ok(!contents.get(puts[1].id).raw.includes('secret.wav'))
  assert.equal(sync.status().pending, 1)
})
