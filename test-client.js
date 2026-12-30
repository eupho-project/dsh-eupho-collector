import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// The DSH asset must be a classic script, not an ES module. Exercise only
// its pure validation and locale data, without a browser, DOM, React or fetch.
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('./client.js')
const logic = source.slice(source.indexOf('const copy ='), source.indexOf('function request('))
const { copy, secure, origin, validStatus, statusLabels, scopeOf, scopeKey, policyOf, rangeOf, checkScan, errorKey } =
  runInNewContext(`${logic}\n;({ copy, secure, origin, validStatus, statusLabels, scopeOf, scopeKey, policyOf, rangeOf, checkScan, errorKey })`, { URL })

test('client registration matches the package; UI labels and placeholders are bilingual', () => {
  const pkg = JSON.parse(read('./package.json'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.ok(source.includes(`id: '${pkg.name}'`) && source.includes(`key: '${pkg.name}'`))
  assert.ok(source.includes("'plugins.bundle.config'"))
  assert.deepEqual([...source.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]), ['react'])
  for (const locale of ['en', 'zh']) {
    const { meta } = JSON.parse(read(`./locale/${locale}.json`))
    assert.ok(meta.title && meta.description && !meta.description.includes('manage.js'))
  }
  const params = s => s.match(/\{\w+\}/g)?.sort() ?? []
  for (const [key, [zh, en]] of Object.entries(copy)) {
    assert.ok(zh && en, key)
    assert.deepEqual(params(zh), params(en), key)
  }
  for (const [, key] of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(copy[key], key)
  for (const action of ['login','logout','policy','enable','pause','resume','retry']) assert.ok(copy[action + 'Done'])
  assert.equal(errorKey('forbidden'), 'forbidden')
  assert.equal(errorKey('server trace containing untrusted input'), 'fallback')
})

test('allow only secure DSH contexts and credential-free HTTPS origins', () => {
  assert.ok(secure(new URL('https://dsh.example'), true))
  assert.ok(secure(new URL('http://[::1]:3000'), true))
  assert.ok(!secure(new URL('http://dsh.example'), true))
  assert.ok(!secure(new URL('https://dsh.example'), false))
  assert.equal(origin('https://TEST.example:443/'), 'https://test.example')
  for (const invalid of ['http://localhost', 'https://x?y', 'https://x/#', 'https://x/..',
    'https://u:pass@x', 'https://x\\path', 'https://x\n.example', 'https:/x', 'https://x/path']) {
    assert.equal(origin(invalid), null)
  }
})

const binding = { instanceId: 'test-server', userId: 3 }
const s = { revision: 'r1', state: '已暂停', binding, login: { ...binding, url: 'https://test.example', authenticated: true },
  media: [], excludedSessions: [], excludedProjects: ['Team A'], maxMiB: 64, queue: 'closed' }
test('credential failures and expiry preserve pause access without promising delivery', () => {
  const active = { ...s, state: '采集中', login: { ...s.login, authenticated: false, legacy: false } }
  const fault = { ...active, credentialError: 'credentials-unavailable' }
  assert.ok(validStatus(fault) && statusLabels(fault).active && statusLabels(fault).authUnknown)
  assert.equal(statusLabels(fault).deliveryLabel, 'deliveryUnknown')
  assert.ok(statusLabels(active).expired)
  assert.equal(statusLabels(active).deliveryLabel, 'deliveryUnknown')
  assert.ok(statusLabels({ ...s, state: '已锁定：非专属 profile' }).locked)
  assert.equal(errorKey('shared-profile'), 'shared-profile')
})

test('policy is explicit, atomic and distinguishes unchosen media from no attachments', () => {
  assert.ok(validStatus(s))
  assert.ok(!validStatus({ ...s, revision: '' }))
  assert.ok(!validStatus({ ...s, login: { ...s.login, userId: 4 } }))
  assert.notEqual(scopeKey(s), scopeKey({ ...s, media: '未选择' }))
  assert.notEqual(scopeKey(s), scopeKey({ ...s, excludedProjects: [] }))
  const d = scopeOf(s)
  assert.deepEqual(structuredClone(policyOf({ ...d, excludedSessions: 'a\nb\na\n' })), {
    media: [], excludedProjects: ['Team A'], excludedSessions: ['a', 'b'], maxMiB: 64,
  })
  for (const maxMiB of ['0', '513', '2.2', '1e2', '']) assert.throws(() => policyOf({ ...d, maxMiB }), /invalid-limit/)
  assert.throws(() => policyOf({ ...d, excludedProjects: ' Team A' }), /invalid-list/)
})

test('local inclusive dates use civil midnight and single-session history omits dates', () => {
  const r = rangeOf({ start: '2026-03-08', end: '2026-03-08', session: 'abc' })
  assert.equal(r.from, new Date(2026, 2, 8).toISOString())
  assert.equal(r.to, new Date(2026, 2, 9).toISOString())
  assert.equal(r.session, 'abc')
  assert.deepEqual(structuredClone(rangeOf({ single: true, session: 'abc' })), { session: 'abc' })
  assert.throws(() => rangeOf({ single: true, session: '' }))
  assert.throws(() => rangeOf({ start: '2026-02-29', end: '2026-03-01' }))
  assert.throws(() => rangeOf({ start: '2026-03-10', end: '2026-03-09' }))
})

test('confirmation requires a matching preview, exact IDs, byte counts and a separate code', () => {
  const range = rangeOf({ start: '2026-04-01', end: '2026-04-02', session: 'abc' })
  const result = { from: range.from, toExclusive: range.to, sessions: 1, turns: 2, attachments: 1, bytes: 128,
    unavailable: 0, duplicate: 0, unreadable: 0, sessionIds: ['abc'], destination: binding, code: 'one-use' }
  checkScan(result, range, s, false)
  for (const change of [{ code: undefined }, { bytes: -1 }, { sessions: 2 }, { sessionIds: ['other'] },
    { destination: { ...binding, userId: 8 } }, { toExclusive: '2026-04-05T00:00:00.000Z' }]) {
    assert.throws(() => checkScan({ ...result, ...change }, range, s, false))
  }
  checkScan({ ...result, sessions: 0, turns: 0, sessionIds: [], code: undefined, destination: undefined }, range, s, false)
  checkScan({ ...result, changedOrSkipped: 1, code: undefined, destination: undefined }, range, s, true)
})
