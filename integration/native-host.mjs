// Optional compatibility probe for the installed DSH runtime. No existing profile,
// keychain, browser, real credentials, network or live Session is used.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync, realpathSync, rmSync, readFileSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import * as plugin from '../index.js'
import { route } from '../native.js'
import { uuid7 } from '../transport.js'

const req = createRequire(join(process.env.DSH_INSTALL_DIR, 'package.json'))
const { Context } = req('@deepseek-ai/cordis')
const { HostConnectionService } = req('@deepseek-ai/dsh-client-connection')
const { SessionStore } = req('@deepseek-ai/dsh-session')
const { default: Credentials } = req('@deepseek-ai/dsh-credentials-local')
const root = realpathSync(tmpdir()), dir = mkdtempSync(join(root, 'eupho-native-'))
const ctx = new Context()
const credentialPath = join(dir, 'test-grants.yaml')
const originalFetch = globalThis.fetch
const instanceId = uuid7(), token = randomUUID(), password = randomUUID()
const url = 'https://eupho.example.invalid'
const headers = { origin: 'https://owner.invalid', host: 'owner.invalid', 'sec-fetch-site':'same-origin',
  'content-type':'application/json', 'x-eupho-client':'settings-v1' }
const legacy = process.env.DSH_EUPHO_DIR
delete process.env.DSH_EUPHO_DIR
const puts = []
let uploaded
const ready = new Promise(resolve => { uploaded = resolve })
globalThis.fetch = async (target, options) => {
  assert.equal(new URL(target).origin, url)
  const path = new URL(target).pathname
  if (path === '/info') return Response.json({ instance_id:instanceId, mode:'normal', api_versions:['dev0-3'], server_version:'0.20.0' })
  if (path.endsWith('/auth/login')) {
    assert.equal(JSON.parse(options.body).password,password)
    return Response.json({access_token:token,user:{id:7},expires_at:'2099-01-01T00:00:00Z'})
  }
  assert.equal(options.headers.authorization,'Bearer '+token)
  if (path.endsWith('/users/me')) return Response.json({id:7})
  if (path.endsWith('/auth/logout')) return new Response(null,{status:204})
  assert.equal(options.method,'PUT')
  const chunks=[]
  for await (const bytes of options.body) chunks.push(bytes)
  const form = await new Response(Buffer.concat(chunks),{headers:options.headers}).formData()
  const meta = JSON.parse(form.get('metadata'))
  puts.push(JSON.parse(await form.get('file').text()))
  uploaded()
  return Response.json({...meta,uploaded_at:new Date().toISOString()},{status:201})
}
try {
  await ctx.plugin(SessionStore)
  await ctx.plugin(Credentials,{path:credentialPath,dshHome:dir,watch:false})
  ctx.provide('profileContext',{dir,home:dir})
  ctx.provide('sessionQuery',{})
  ctx.provide('workingDirectory',{get: s => s.header.cwd})
  ctx.provide('workspaceRegistry',{list:()=>[]})
  ctx.provide('attachments',{})
  await ctx.plugin(scope => { new HostConnectionService(scope, ['owner.invalid'], {}) })
  const router = ctx.connection.createSharedFetchHandler('/api')
  const request = (data, peer=ctx.connection.browserPeer) => router.fetch(new Request('http://dsh.internal'+route,
    {method:'POST',headers,body:JSON.stringify(data)}),peer)
  let revision
  async function call(action, args={}) {
    const response = await request({action, revision, ...args})
    const body = await response.text()
    assert(!body.includes(token) && !body.includes(password))
    assert.equal(response.status,200,body)
    const {result} = JSON.parse(body)
    if (result.revision) revision=result.revision
    return result
  }
  const fiber = await ctx.plugin(plugin)
  assert.equal((await request({action:'status'}, {principal:{kind:'guest'}})).status,403)
  assert.equal((await call('status')).login,null)
  assert.equal((await call('probe',{url})).instanceId,instanceId)
  const bound = await call('login',{url,instanceId,username:'sample',password})
  assert.equal(bound.login.authenticated,true)
  assert.ok(!readFileSync(credentialPath,'utf8').includes(password))
  await call('policy',{media:[],maxMiB:64,excludedProjects:[],excludedSessions:[]})
  await call('enable',{exclusive:true})
  const session = ctx.sessions.create('example',{meta:{cwd:'/synthetic'}})
  const m = {id:'q1',role:'user',source:{kind:'user',rpcId:'demo'},content:[{type:'text',text:'request'}]}
  session.append('agent/inbox/spliced',{inserted:[m],target:'next-turn',start:0,removedCount:0})
  session.append('turn/start',{turn:1})
  session.append('user/message',m,{surfaceOp:'append'})
  session.append('assistant/message',{turn:1,step:1,message:{role:'assistant',content:[{type:'text',text:'answer'}],source:{kind:'model',model:'demo',provider:'mock'}},stream:[]},{surfaceOp:'append'})
  session.append('turn/end',{turn:1,reason:{kind:'completed'}})
  await Promise.race([ready,new Promise((_,reject)=>{ setTimeout(()=>reject(Error('missing synthetic PUT')),3000).unref() })])
  assert.deepEqual(puts[0].messages.map(m=>m.parts[0].text),['request','answer'])
  await call('pause')
  await fiber.dispose()
  assert.equal((await request({action:'status'})).status,404)
  await ctx.plugin(plugin)
  const restored = await call('status')
  assert.equal(restored.login.authenticated,true)
  assert.equal(restored.state,'已暂停')
  assert.equal((await call('logout')).login.authenticated,false)
  assert(!readFileSync(credentialPath,'utf8').includes(token))
  console.log('OK: Cordis, DSH credentials, owner-only route, SessionStore, upload, pause, reload, logout')
} finally {
  await ctx.fiber.dispose()
  if (legacy !== undefined) process.env.DSH_EUPHO_DIR = legacy
  globalThis.fetch = originalFetch
  assert(dir===realpathSync(dir) && dirname(dir)===root && basename(dir).startsWith('eupho-native-'))
  rmSync(dir,{recursive:true})
}
