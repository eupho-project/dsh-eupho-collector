// Only accept the ephemeral loopback server started by check.py. No profile or keyring access.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Transport } from '../transport.js'
import { Sync, installation } from '../sync.js'
import { TurnFold, enqueue } from '../events.js'

const [root, port] = process.argv.slice(2)
assert.match(port, /^\d+$/)
const url = `https://127.0.0.1:${port}`
const { password, files } = JSON.parse(readFileSync(0,'utf8'))
const client = new Transport(url)
const account = await client.login('sample', password, installation(root))
const sync = new Sync({dir:root, url, ...account})
const data = new Map()
function block(key, name, type = 'file') {
  const payload = Buffer.from(files[key],'base64')
  const attachmentId = 'sha256:' + createHash('sha256').update(payload).digest('hex')
  data.set(attachmentId, payload)
  return { type, attachment: { name, bytes:payload.length, attachmentId, ...(type==='image' ? {mediaType:'image/png',width:1,height:1} : {}) } }
}
const fold = new TurnFold({version:4, id:'synthetic', cwd:'/synthetic/demo'}, {
  media:['file','audio','image'], maxBytes:1024*1024, sessions:[], projects:[],
})
const start = Date.parse('2026-01-01T23:59:59.998Z')
let seq = 0, ctx, session, item
if (process.env.ACF_DSH_INSTALL) {
  const { createRequire } = await import('node:module')
  const req = createRequire(process.env.ACF_DSH_INSTALL + '/package.json')
  const {Context} = req('@deepseek-ai/cordis')
  const {SessionStore} = req('@deepseek-ai/dsh-session')
  ctx = new Context()
  await ctx.plugin(SessionStore)
  session = ctx.sessions.create('synthetic', {meta: {cwd:'/synthetic/demo'}})
  ctx.on('session/event', (s, e) => { if (s.id === 'synthetic') item = fold.accept(e) })
}
function event(type, data) {
  const surface = ['user/message', 'assistant/message'].includes(type) ? {surfaceOp:'append'} : {}
  if (session) session.append(type, data, surface)
  else item = fold.accept({seq, time:start+(seq++), type, data, ...surface})
}
const m = {id:'u1',role:'user',source:{kind:'user',rpcId:'synthetic-rpc'},content:[
  {type:'text',text:'合成表格'},block('table','sample.csv'),{type:'text',text:'和说明'},block('voice','note.wav'),block('table','skip.mp4'),
]}
event('agent/inbox/spliced',{target:'next-turn',inserted:[m],start:0,removedCount:0})
event('turn/start',{turn:1})
event('user/message',m)
event('assistant/message',{turn:1, step:1, stream:[], message:{id:'a1',role:'assistant',source:{kind:'model',model:'synthetic-model'},
  content:[{type:'text', text:'已绘制。'},block('chart','plot.png','image')]}})
event('turn/end',{turn:1,reason:{kind:'completed'}})
if (ctx) { await ctx.fiber.dispose(); console.log('Cordis: ephemeral SessionStore event stream verified') }
assert.ok(item)
const attachments = {
  readImage: async ref=>({data:data.get(ref.attachmentId)}),
  async *readFileStream(ref) {yield data.get(ref.attachmentId)},
}
try {
  const signal = new AbortController().signal
  await enqueue(sync,item,attachments,signal)
  const result = await sync.drain()
  assert.equal(result.sent,1,JSON.stringify(result))
  assert.equal(await sync.enqueue(item.doc,()=>assert.fail('duplicate attachment read')),'duplicate')
  assert.equal((await sync.drain()).sent,1)
} finally {sync.close()}
