// This module accepts *already attributed* parts, never a model request or a DSH log.
export const KINDS = ['image', 'audio', 'video', 'file']
const roles = ['user', 'assistant']
const valid = s => typeof s === 'string' && s.length > 0 && s.isWellFormed() && !s.includes('\0')
const label = s => valid(s) && [...s].length <= 1024
export const safeName = s => valid(s) && s.trim() && [...s].length <= 255 &&
  !/[/\\:\x00-\x1f\x7f]/.test(s) && s !== '.' && s !== '..'
function id(s) {
  if (!valid(s) || !s.trim() || [...s].length > 256 || /[\x00-\x1f\x7f]/.test(s)) throw Error('Invalid identifier')
  return s
}
function time(s) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(s) ||
      !Number.isFinite(Date.parse(s)) || new Date(s).toISOString().slice(0, 19) !== s.slice(0, 19)) throw Error('Invalid timestamp')
  return s
}
function asset(a, kind) {
  if (!a || !roles.includes(a.origin) || !['original', 'normalized', 'preview', 'unknown'].includes(a.quality)) throw Error('Invalid attachment')
  const out = { id: id(a.id), origin: a.origin, quality: a.quality }
  if (a.location?.type === 'unavailable' && ['source_missing', 'excluded_by_policy', 'too_large', 'unsupported'].includes(a.location.reason)) {
    return { ...out, location: { type: 'unavailable', reason: a.location.reason } }
  }
  if (a.location?.type !== 'pending' || !/^[a-f0-9]{64}$/.test(a.sha256) || !Number.isSafeInteger(a.size_bytes) || a.size_bytes < 0 ||
      !/^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(a.media_type) ||
      (kind !== 'file' && !a.media_type.startsWith(kind + '/'))) throw Error('Invalid pending attachment')
  if (safeName(a.name)) out.name = a.name
  return { ...out, media_type: a.media_type, size_bytes: a.size_bytes, sha256: a.sha256, location: { type: 'pending' } }
}

/** Pure ACF producer. Pending locations are private to Sync.enqueue, not wire data. */
export function convertTurn({ conversation: c, turn: t, messages, assets = [] }) {
  if (!['interactive', 'goal'].includes(t.interaction_type) || !['completed', 'failed', 'interrupted'].includes(t.status)) return null
  const conversation = { id: id(c.id) }
  if (label(c.title)) conversation.title = c.title
  if (safeName(c.project)) conversation.project = c.project
  if (c.forked_from && c.forked_from !== c.id) conversation.forked_from = id(c.forked_from)
  const turn = { id: id(t.id), interaction_type: t.interaction_type, status: t.status, started_at: time(t.started_at), ended_at: time(t.ended_at) }
  const refs = new Map(), seen = new Set(), output = []
  const byId = new Map(assets.map(a => [a.id, a]))
  if (byId.size !== assets.length) throw Error('Duplicate attachment')
  let last = Date.parse(turn.started_at)
  for (const m of messages) {
    if (!roles.includes(m.role)) continue
    const parts = []
    for (const p of m.parts) {
      if (p.type === 'text' && p.text) {
        if (!valid(p.text)) throw Error('Invalid visible text')
        parts.push({ type: 'text', text: p.text })
      } else if (KINDS.includes(p.type)) {
        const ref = asset(byId.get(p.asset_id), p.type)
        refs.set(ref.id, ref)
        parts.push({ type: p.type, asset_id: ref.id })
      }
    }
    if (!parts.length) continue
    const message = { id: id(m.id), role: m.role, created_at: time(m.created_at), parts }
    if (seen.has(m.id) || Date.parse(m.created_at) < last) throw Error('Invalid event order')
    last = Date.parse(m.created_at)
    seen.add(m.id)
    if (m.parent_id && m.parent_id !== m.id) message.parent_id = id(m.parent_id)
    if (m.interrupted === true) message.interrupted = true
    if (m.role === 'assistant' && label(m.model?.name)) {
      message.model = { name: m.model.name }
      if (label(m.model.provider)) message.model.provider = m.model.provider
    }
    output.push(message)
  }
  if (!output.length) return null
  if (Date.parse(turn.ended_at) < last) throw Error('Invalid turn end')
  return { schema_version: 1, platform: 'dsh', conversation, turn, messages: output, assets: [...refs.values()] }
}
