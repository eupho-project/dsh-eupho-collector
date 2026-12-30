// Core 0.20 / dev0-3. No redirect, ambient cookies, response bodies or URLs in errors.
import { randomBytes } from 'node:crypto'

export const uuid7 = () => {
  const b = randomBytes(16)
  b.writeUIntBE(Date.now(), 0, 6)
  b[6] = 0x70 | (b[6] & 15)
  b[8] = 0x80 | (b[8] & 63)
  const hex = b.toString('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
export const base = '/api/dev0-3'

export class SyncError extends Error {
  constructor(code, retryable = false) {
    super(code)
    this.retryable = retryable
  }
}

export function server(value) {
  let url
  try { url = new URL(value) } catch { throw new SyncError('invalid-url') }
  if (url.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw new SyncError('expected-https-origin')
  }
  return url.origin
}

export class Transport {
  constructor(url, fetcher = globalThis.fetch) {
    this.url = server(url)
    this.fetcher = fetcher
  }

  async request(path, { method = 'GET', headers = {}, body, signal, token } = {}) {
    if (token) headers.authorization = `Bearer ${token}`
    const timeout = AbortSignal.timeout(method === 'PUT' ? 600000 : 30000)
    try {
      const response = await this.fetcher(this.url + path, {
        method, headers, body, duplex: 'half', redirect: 'manual', credentials: 'omit',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
      const status = response.status
      if (path === base + '/auth/logout' && method === 'POST' && status === 204) return {}
      if (status !== 200 && !(method === 'PUT' && status === 201)) {
        await response.body?.cancel().catch(() => {})
        throw new SyncError(`http-${status}`, status >= 500 || [408, 429].includes(status))
      }
      const chunks = []
      let size = 0
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > 65536) throw new SyncError('response-too-large')
        chunks.push(chunk)
      }
      const obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new SyncError('invalid-response')
      return obj
    } catch (e) {
      if (e instanceof SyncError) throw e
      if (signal?.aborted) throw new SyncError('paused', true)
      if (e instanceof SyntaxError) throw new SyncError('invalid-response')
      throw new SyncError('network-error', true)
    }
  }

  async info(expected, signal) {
    const info = await this.request('/info', { signal })
    if (info.mode !== 'normal' || !uuid.test(info.instance_id) || !info.server_version ||
        !Array.isArray(info.api_versions) || !info.api_versions.includes('dev0-3') ||
        (expected && info.instance_id !== expected)) throw new SyncError('instance-mismatch')
    return info.instance_id
  }

  async check({ instanceId, userId, token }, signal) {
    await this.info(instanceId, signal)
    const me = await this.request(base + '/users/me', { token, signal })
    if (!Number.isSafeInteger(userId) || userId < 1 || me.id !== userId) throw new SyncError('account-mismatch')
  }

  async login(username, password, deviceId, expectedId, signal) {
    const instanceId = await this.info(expectedId, signal)
    const result = await this.request(base + '/auth/login', {
      method: 'POST', signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password, device_id: deviceId }),
    })
    const auth = { instanceId, userId: result.user?.id, token: result.access_token }
    if (typeof auth.token !== 'string' || !auth.token || !Number.isFinite(Date.parse(result.expires_at))) {
      throw new SyncError('invalid-login-response')
    }
    await this.check(auth, signal)
    return { ...auth, expiresAt: new Date(result.expires_at).toISOString() }
  }

  async logout(token, signal) {
    await this.request(base + '/auth/logout', { method: 'POST', token, signal })
  }

  async upload(metadata, chunks, token, signal) {
    const boundary = `acf-${randomBytes(24).toString('hex')}`
    const start = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="metadata"\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\n` +
      'Content-Disposition: form-data; name="file"; filename="payload"\r\nContent-Type: application/octet-stream\r\n\r\n')
    const end = Buffer.from(`\r\n--${boundary}--\r\n`)
    async function *multipart() {
      yield start
      yield *chunks
      yield end
    }
    const result = await this.request(`${base}/raw-data/${metadata.id}`, {
      method: 'PUT', token, signal, body: multipart(), headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(start.length + metadata.file_size_bytes + end.length),
      },
    })
    if (result.id !== metadata.id || result.sha256 !== metadata.sha256 ||
        result.file_size_bytes !== metadata.file_size_bytes || !Number.isFinite(Date.parse(result.uploaded_at))) {
      throw new SyncError('receipt-mismatch')
    }
  }
}
