import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { randomUUID } from 'node:crypto'
import { NativeControl, readToken, route } from './native.js'
import { Collector } from './collector.js'
import { Sync, installation } from './sync.js'
import { uuid7 } from './transport.js'
import { apply } from './index.js'

const url = 'https://archive.example.invalid'
const headers = {host:'owner.invalid', origin:'https://owner.invalid', 'sec-fetch-site':'same-origin',
  'x-eupho-client':'settings-v1', 'content-type':'application/json'}
const policy = {media:[], excludedSessions:[], excludedProjects:[], maxMiB:64}
function fresh(t, finish) {
  const root = realpathSync(tmpdir())
  const dir = mkdtempSync(join(root,'native-fixture-'))
  t.after(async () => {
    try { await finish?.() } finally {
    assert(realpathSync(dir) === dir && dirname(dir) === root && basename(dir).startsWith('native-fixture-'))
    rmSync(dir,{recursive:true})
    }
  })
  return dir
}
function snapshot() {
  const m = {id:'u1',role:'user',source:{kind:'user',rpcId:'r'},content:[{type:'text',text:'private sample text'}]}
  const events = [
    ['agent/inbox/spliced',{target:'next-turn',inserted:[m]}],['turn/start',{turn:1}],
    ['user/message',m],['turn/end',{turn:1,reason:{kind:'completed'}}],
  ].map(([type,data],seq)=>({type,data,seq,time:1700000000000+seq,surfaceOp:'append'}))
  return {session:{id:'session',cwd:'/fake/fixture',createdAt:1699999999999,version:4},events,inheritedEventCount:0}
}
async function fixture(t, legacy=false) {
  let finish
  const dir = fresh(t, () => finish?.()), instanceId=uuid7(), token=randomUUID(), password=randomUUID(), docs=new Map()
  const requests=[]
  const f = {dir, instanceId, password, token, userId:42, instance:instanceId, docs, requests, loginError:false, uploads:0, history:0}
  if (legacy) writeFileSync(join(dir,'binding.json'),JSON.stringify({url,instanceId,deviceId:installation(dir),userId:42}))
  const credentials = {
    async readRecord(key) { if (f.failRead) throw Error(password); return docs.get(key) },
    async modifyRecord(key,fn) {
      if (f.failWrite) throw Error('sensitive text: '+token)
      docs.set(key,await fn(docs.get(key))); return docs.get(key)
    },
    async deleteRecord(key) { docs.delete(key) },
  }
  const fetcher = async (target, {method,headers,body}) => {
    assert.equal(new URL(target).origin,url)
    const path = new URL(target).pathname
    requests.push(path)
    if (path === '/info') return Response.json({mode:f.mock?'mock':'normal', api_versions:['dev0-3'], instance_id:f.instance, server_version:'0.20.0'})
    if (path.endsWith('auth/login')) {
      if (f.loginError) return new Response(password,{status:401})
      assert.equal(JSON.parse(body).password,password)
      return Response.json({access_token:token,user:{id:f.userId},expires_at:'2099-01-01T00:00:00Z'})
    }
    assert.equal(headers.authorization,`Bearer ${token}`)
    if (path.endsWith('users/me')) return Response.json({id:f.userId})
    if (path.endsWith('auth/logout')) return new Response(null,{status:f.logoutError?500:204})
    assert.equal(method,'PUT')
    f.uploads++
    if (f.offline) throw Error('network down')
    const chunks=[]
    for await (const b of body) chunks.push(b)
    const data=await new Response(Buffer.concat(chunks),{headers}).formData()
    return Response.json({...JSON.parse(data.get('metadata')),uploaded_at:new Date().toISOString()},{status:201})
  }
  const ctx={profileContext:{dir,home:dir},workspaceRegistry:{list:()=>[]},sessionQuery:{
    listSessions:async()=>[{header:snapshot().session}],readSession:async()=>{f.history++;const s=snapshot(); if(f.shared) s.events[0].data.inserted[0].source.principal={kind:'guest'}; return s},
  }}
  const collector=new Collector(ctx,dir,()=>new Sync({dir,fetcher,readToken:b=>readToken(credentials,b)}))
  const control=new NativeControl(collector,credentials,fetcher)
  f.collector=collector
  finish = async()=>{await control.close(); for (const file of readdirSync(dir)) {
    const bytes=readFileSync(join(dir,file))
    assert(!bytes.includes(password) && !bytes.includes(token))
  }}
  f.input={url,instanceId,username:'tester',password}
  f.call=async(action,args={},error=null,override={})=>{
    const req=new Request('http://dsh.internal'+route,{method:'POST',headers:{...headers,...override},body:JSON.stringify({action,revision:f.rev,...args})})
    const response = await control.request(req)
    assert.equal(response.headers.get('cache-control'),'no-store')
    const text=await response.text()
    assert(!text.includes(password) && !text.includes(token) && !text.includes('private sample text'))
    const data=JSON.parse(text)
    if (error) { assert.equal(data.error,error); assert(!response.ok); return }
    assert.equal(response.status,200,text)
    if (data.result.revision) f.rev=data.result.revision
    return data.result
  }
  await f.call('status')
  f.enable=async()=>{await f.call('login',f.input);await f.call('policy',policy);await f.call('enable',{exclusive:true})}
  return f
}

test('authenticated route additionally rejects foreign, insecure, simple and oversized requests', async t=>{
  const f=await fixture(t)
  for (const override of [{origin:'https://wrong.invalid'}, {origin:'http://owner.invalid'}, {'sec-fetch-site':'cross-site'}, {'x-eupho-client':''}]) {
    await f.call('login',f.input,'forbidden',override)
  }
  await f.call('login',f.input,'invalid-input',{'content-type':'text/plain'})
  await f.call('probe',{url,password:f.password},'invalid-input')
  await f.call('login',{...f.input,password:'x'.repeat(65536)},'invalid-input')
  for (const value of ['http://example.org','https://u:p@host','https://host/a/..','https://host/?q']) {
    await f.call('probe',{url:value},'expected-https-origin')
  }
  assert.deepEqual(f.requests,[])
})

test('no login to an unverified or changed target; store failure is private and never enables',async t=>{
  const f=await fixture(t)
  assert.equal((await f.call('probe',{url})).instanceId,f.instanceId)
  f.mock=true
  await f.call('login',f.input,'instance-mismatch')
  f.mock=false
  await f.call('login',{...f.input,instanceId:uuid7()},'instance-mismatch')
  assert(f.requests.every(path=>path==='/info'))
  f.loginError=true
  await f.call('login',f.input,'http-401')
  f.loginError=false; f.failWrite=true
  await f.call('login',f.input,'credentials-unavailable')
  assert.equal((await f.call('status')).login,null)
  assert.equal(f.docs.size,0)
  assert.equal(f.uploads,0)
})

test('web login, atomic consent, stale tabs, logout and reauthentication never rebind',async t=>{
  const f=await fixture(t)
  await f.call('enable',{exclusive:true},'login-required')
  const state=await f.call('login',f.input)
  assert.equal(state.login.authenticated,true)
  assert.equal(state.state,'未启用')
  assert.equal(f.docs.size,1)
  await f.call('enable',{exclusive:true},'invalid-input')
  await f.call('policy',{...policy,maxMiB:0},'invalid-input')
  const saved=await f.call('policy',policy)
  assert.deepEqual(saved.media,[])
  await f.call('policy',{...policy,revision:state.revision},'stale-state')
  await f.call('enable',{exclusive:false},'invalid-input')
  assert.equal((await f.call('enable',{exclusive:true})).state,'采集中')
  assert.equal(f.history,0)
  await f.call('login',f.input,'pause-first')
  await f.call('probe',{url:'https://another.invalid'},'instance-mismatch')
  f.logoutError=true
  const out=await f.call('logout')
  assert.equal(out.state,'已暂停'); assert.equal(out.revocation,'unknown'); assert.equal(f.docs.size,0)
  await f.call('resume',{},'login-required')
  f.userId=43
  await f.call('login',f.input,'account-mismatch')
  f.userId=42
  assert.equal((await f.call('login',f.input)).state,'已暂停')
  assert.equal((await f.call('resume')).state,'采集中')
})

test('history preview returns no text; single-use confirmation and temporary retry use the same queue',async t=>{
  const f=await fixture(t)
  await f.enable()
  const p=await f.call('preview',{session:'session'})
  assert.equal(p.turns,1); assert.deepEqual(p.sessionIds,['session']); assert(p.code)
  assert.equal(f.uploads,0)
  await f.call('policy',{...policy,excludedProjects:['fixture']})
  await f.call('confirm',{code:p.code},'invalid-preview')
  assert.equal((await f.call('preview',{session:'session'})).turns,0)
  await f.call('policy',policy)
  const {code}=await f.call('preview',{from:'2023-01-01T00:00:00.000Z',to:'2024-01-01T00:00:00.000Z'})
  f.offline=true
  assert.equal((await f.call('confirm',{code})).turns,1)
  await f.collector.draining
  await f.call('confirm',{code},'invalid-preview')
  assert.equal((await f.call('status')).queue.pending,1)
  f.offline=false
  await f.call('retry'); await f.collector.draining
  assert.equal((await f.call('status')).queue.sent,1)
  assert.equal(f.uploads,2)
})

test('legacy binding requires fresh sign-in; missing native grant never falls back to keyring',async t=>{
  const f=await fixture(t,true)
  assert.equal((await f.call('status')).login.legacy,true)
  await f.enable()
  assert.equal((await f.call('status')).login.legacy,false)
  f.docs.clear()
  await f.call('preview',{session:'session'},'login-required')
  assert.equal(f.history,0)
  assert.equal((await f.call('pause')).state,'已暂停')
})

test('default storage is automatic and exclusive; no configured path, CLI or secrets needed',async t=>{
  const dir=fresh(t), before=process.env.DSH_EUPHO_DIR
  delete process.env.DSH_EUPHO_DIR
  const routes=new Map()
  let cleanup
  const ctx={profileContext:{dir,home:dir},on:()=>{},effect:effect=>{cleanup=effect()},
    connection:{fetch:{register:r=>{routes.set(r.path,r);return ()=>routes.delete(r.path)}}}}
  try {
    await apply(ctx)
    assert.deepEqual(routes.get(route).methods,['POST'])
    await assert.rejects(apply(ctx),/Host/)
    assert.equal(readdirSync(join(dir,'.eupho-collector')).includes('collector.sock'),false)
    await cleanup(); assert.equal(routes.size,0)
    await apply(ctx); await cleanup()
  } finally { if (before!==undefined) process.env.DSH_EUPHO_DIR=before }
})

test('credential backend failure cannot hide the pause control', async t=>{
  const f=await fixture(t)
  await f.enable()
  f.failRead=true
  const status=await f.call('status')
  assert.equal(status.state,'采集中')
  assert.equal(status.credentialError,'credentials-unavailable')
  assert.equal((await f.call('pause')).state,'已暂停')
})

test('shared history locks the collector and reports the reason without content',async t=>{
  const f=await fixture(t)
  await f.enable()
  f.shared=true
  await f.call('preview',{session:'session'},'shared-profile')
  assert.match((await f.call('status')).state,/已锁定/)
  await f.call('resume',{},'shared-profile')
  assert.equal(f.uploads,0)
})
