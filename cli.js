#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { installation, readBinding, secretKey } from './sync.js'
import { Transport, SyncError } from './transport.js'

async function saveToken(binding, token) {
  await new Promise((resolve, reject) => {
    const proc = spawn('secret-tool', ['store', '--label=DSH Eupho collector', ...secretKey(binding)],
      { stdio: ['pipe', 'ignore', 'ignore'], timeout: 30000 })
    const fail = () => reject(new SyncError('secret-service-unavailable'))
    proc.once('error', fail)
    proc.stdin.once('error', fail)
    proc.once('close', code => code === 0 ? resolve() : fail())
    proc.stdin.end(token)
  })
}

async function login() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    dir: { type: 'string' }, url: { type: 'string' }, username: { type: 'string' },
  } })
  const { dir, url, username } = values
  if (positionals.length !== 1 || positionals[0] !== 'login' || !dir || !username || !url || !process.stdin.isTTY) {
    throw new SyncError('在终端运行：node cli.js login --dir /绝对私有目录 --url https://服务器 --username 用户名')
  }
  const client = new Transport(url)
  const deviceId = installation(dir)
  let old
  try { old = readBinding(dir) } catch (e) { if (e.code !== 'ENOENT') throw e }
  if (old?.auth === 'dsh') throw new SyncError('已使用 DSH 原生登录，请在插件页暂停并重新登录。')
  if (old && (old.url !== client.url || old.deviceId !== deviceId)) throw new SyncError('binding-mismatch')
  const instanceId = await client.info(old?.instanceId)
  console.log(`即将登录 ${client.url}，实例 ${instanceId}。仅绑定账号，不开启采集。`)
  const muted = new Writable({ write(_chunk, _encoding, done) { done() } })
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true, historySize: 0 })
  rl.once('SIGINT', () => rl.close())
  let password
  try {
    process.stderr.write('密码（不回显，Ctrl+C 取消）：')
    password = await rl.question('')
  } finally { rl.close(); process.stderr.write('\n') }
  const { userId, token } = await client.login(username, password, deviceId, instanceId)
  if (old && userId !== old.userId) throw new SyncError('account-mismatch')
  const binding = { url: client.url, instanceId, userId, deviceId }
  await saveToken(binding, token)
  if (!old) writeFileSync(join(dir, 'binding.json'), JSON.stringify(binding), { mode: 0o600, flag: 'wx' })
  console.log(`已绑定账号 ID ${userId}；凭据存入系统密钥环。重新登录后请重启插件以恢复暂停的队列。`)
}

login().catch(error => {
  console.error(error instanceof SyncError ? error.message : '登录或保存失败，未启用采集。请检查私有目录和系统密钥环。')
  process.exitCode = 1
})
