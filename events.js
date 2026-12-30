import { createHash } from 'node:crypto'
import { convertTurn, safeName } from './convert.js'

const iso = ms => new Date(ms).toISOString()
const digest = value => createHash('sha256').update(value).digest('hex')
const messageId = (session, seq) => `dsh:${digest(session)}:${seq}`
const unsafeTurn = new Set(['schedule', 'scheduled', 'automation', 'subagent', 'cron'])
export const main = h => h.version === 4 && h.origin === undefined && !h.delegationDepth && (!h.parentSession || h.isSeeded)
export const foreign = e => (['user/message', 'command/run'].includes(e.type) && e.data.source?.principal !== undefined) ||
  (e.type === 'agent/inbox/spliced' && e.data.inserted.some(m => m.source?.principal !== undefined))
const web = source => ['user', 'retry'].includes(source?.kind) && source.form === undefined &&
  typeof source.rpcId === 'string' && source.rpcId.length > 0 && source.principal === undefined
export function project(cwd, workspaces) {
  const title = workspaces?.get(cwd)
  // An unsafe title is not evidence for a different, permissible project name.
  if (title != null && title !== '') return safeName(title) ? title : undefined
  const name = cwd?.split(/[/\\]/).filter(Boolean).at(-1)
  return safeName(name) ? name : undefined
}
export function allowed(policy, conversation, kinds = []) {
  return !policy.sessions.includes(conversation.id) &&
    (!policy.projects.length || (!!conversation.project && !policy.projects.includes(conversation.project))) &&
    kinds.every(kind => policy.media.includes(kind))
}

// Generic DSH files have no MIME record. Only classify known audio/video suffixes;
// other uploads stay generic, never inferred from paths in chat text.
const mime = new Map(Object.entries({
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', pdf: 'application/pdf',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
}))
function attach(frame, role, block, policy) {
  const ref = block.attachment
  const image = block.type === 'image'
  const media = image ? ref?.mediaType : mime.get(ref?.name?.split('.').at(-1).toLowerCase()) ?? 'application/octet-stream'
  const kind = image ? 'image' : /^(audio|video|image)\//.test(media) ? media.split('/')[0] : 'file'
  const id = `a${frame.assets.length + 1}`
  const asset = { id, origin: role, quality: ref ? image ? 'normalized' : 'original' : 'unknown' }
  const hash = /^sha256:([a-f0-9]{64})$/.exec(ref?.attachmentId)?.[1]
  let reason
  if (!policy.media.includes(kind)) reason = 'excluded_by_policy'
  else if (!hash || !Number.isSafeInteger(ref.bytes) || ref.bytes < 0 ||
    (image ? !/^image\/(png|jpeg|webp|gif)$/.test(media) : !safeName(ref.name))) reason = 'unsupported'
  else if (ref.bytes > policy.maxBytes) reason = 'too_large'
  if (reason) asset.location = { type: 'unavailable', reason }
  else {
    Object.assign(asset, { location: { type: 'pending' }, media_type: media, size_bytes: ref.bytes, sha256: hash, name: ref.name })
    frame.sources.set(id, { image, ref })
  }
  frame.assets.push(asset)
  return { type: kind, asset_id: id }
}

// dsh-image-gen 0.12.5: its generic cards are built from these *presentation*
// references. Do not inspect the model-facing result content, arguments, path,
// SVG, original-file keys or other tools' private metadata.
const imageTools = new Set(['generate_image', 'edit_image', 'generate_images'])
const dimensions = d => Number.isSafeInteger(d?.width) && d.width > 0 && Number.isSafeInteger(d.height) && d.height > 0
function imageCard(frame, d, policy, callSeq) {
  const m = d.message, call = frame.calls.get(m?.toolCallId)
  frame.calls.delete(m?.toolCallId)
  if (!call || call.seq !== callSeq || call.step !== d.step || d.error || m.role !== 'tool' || m.isError || m.source?.kind !== 'tool' ||
      m.source.callId !== m.toolCallId) return []
  const cards = call.name === 'generate_images' ?
    d.meta?.kind === 'dsh-image-gen-batch' && Array.isArray(d.meta.images) ? d.meta.images : [] : [d.meta]
  const parts = []
  for (const card of cards) {
    if (card?.kind !== 'dsh-image-gen') continue
    const r = card.attachment
    if (!dimensions(r) || !Number.isSafeInteger(r.bytes) || r.bytes < 0 || !/^sha256:[a-f0-9]{64}$/.test(r.attachmentId) ||
      !/^image\/(png|jpeg|webp|gif)$/.test(r.mediaType) || (r.name !== undefined && typeof r.name !== 'string') ||
      (r.originalDimensions !== undefined && !dimensions(r.originalDimensions))) continue
    const { attachmentId, mediaType, bytes, width, height } = r
    const attachment = { attachmentId, mediaType, bytes, width, height }
    if (safeName(r.name)) attachment.name = r.name
    if (r.originalDimensions) attachment.originalDimensions = { width: r.originalDimensions.width, height: r.originalDimensions.height }
    parts.push(attach(frame, 'assistant', { type: 'image', attachment }, policy))
  }
  return parts
}

/** One streaming fold for both live events and readSession snapshots. No replay of model requests. */
export class TurnFold {
  constructor(header, policy, cwd = header.cwd) {
    this.header = header
    this.policy = policy
    this.project = project(cwd, policy.workspaces)
    this.inbox = new Map()
  }
  accept({ seq, type, data: d, time, surfaceOp, sourceEventSeqs }) {
    const h = this.header, p = this.policy
    if (!main(h) || p.sessions.includes(h.id) || this.foreign) return
    if (foreign({ type, data: d })) { this.foreign = true; this.frame = undefined; this.inbox.clear(); return }
    if (type === 'working-directory/change') {
      this.project = project(d.cwd, p.workspaces)
      // Never split or relabel a turn across two differently scoped projects.
      this.frame = this.goal = this.title = undefined
      this.inbox.clear()
      return
    }
    const conversation = { id: h.id, project: this.project }
    if (!allowed(p, conversation)) return
    if (type === 'session/title') { this.title = d.title; return }
    if (type === 'agent/inbox/spliced') {
      for (const m of d.inserted) {
        if (this.inbox.size >= 1024) this.inbox.clear()
        const fromCommand = !!this.command && m.source?.kind === 'user' && !m.source.rpcId
        // Keep only the direct input, never an injection or a mutated pre-step body.
        this.inbox.set(m.id, { target: d.target, kind: m.source?.kind, rpcId: m.source?.rpcId,
          user: web(m.source) || fromCommand ? m.content : undefined, fromCommand })
      }
      return
    }
    if (type === 'command/run' && d.name === 'goal' && d.source?.kind === 'user') {
      this.command = { id: d.commandId, time, seq, args: d.args }
      return
    }
    if (type === 'command/done' && this.command?.id === d.commandId) {
      if (d.kind !== 'success') this.goal = undefined
      this.command = undefined
      return
    }
    if (type === 'turn/start') {
      this.frame = { start: time, seq, number: d.turn, messages: [], assets: [], sources: new Map(), calls: new Map() }
      return
    }
    const f = this.frame
    if (type === 'goal/change') {
      // The driver writes synthetic user prompts. Authorize its replies only for a
      // matching active goal established by a human command or a direct user turn.
      const trusted = this.command || (f?.human && !f.reject) ||
        (d.operation !== 'create' && this.goal?.id === d.goal?.id && f?.goal && !f.reject)
      this.goal = trusted && d.version === 1 && d.goal?.phase === 'active' && d.goal.id ?
        { id: d.goal.id, revision: d.goal.revision, command: this.command } : undefined
      return
    }
    if (!f || f.reject) return
    if (type === 'user/message' && surfaceOp === 'append' && !sourceEventSeqs && d.role === 'user') {
      const input = this.inbox.get(d.id)
      this.inbox.delete(d.id)
      const kind = d.source?.kind
      if (kind === 'goal') {
        if (!this.goal || this.goal.id !== d.source.goalId || this.goal.revision !== d.source.revision ||
          !Number.isSafeInteger(d.source.round) || d.source.round < 1 || input?.kind !== 'goal') { f.reject = true; return }
        f.goal = true
        const command = this.goal.command
        if (command?.args && !f.messages.length) {
          f.messages.push({ id: messageId(h.id, command.seq), role: 'user', created_at: iso(command.time),
            parts: [{ type: 'text', text: `/goal${command.args}` }] })
          this.goal.command = undefined
        }
        return
      }
      if (kind !== 'user' && kind !== 'retry') {
        if (unsafeTurn.has(kind) || input?.target === 'next-turn') f.reject = true
        return
      }
      if (!input?.user || input.kind !== kind || (!input.fromCommand && (!web(d.source) || input.rpcId !== d.source.rpcId))) {
        f.reject = true
        return
      }
      f.human = true
      if (kind === 'retry') return
      const parts = []
      for (const block of input.user) {
        if (block.type === 'text' && block.text && !input.fromCommand) parts.push({ type: 'text', text: block.text })
        if (block.type === 'image' || block.type === 'file') parts.push(attach(f, 'user', block, p))
      }
      if (parts.length) f.messages.push({ id: messageId(h.id, seq), role: 'user', created_at: iso(time), parts })
    } else if (type === 'assistant/message' && d.turn === f.number && surfaceOp === 'append') {
      if (!f.human && !f.goal) { f.reject = true; return }
      const m = d.message
      if (m.role !== 'assistant' || m.source?.kind !== 'model') return
      const parts = []
      for (const block of m.content) {
        if (block.type === 'text' && block.text) parts.push({ type: 'text', text: block.text })
        if (block.type === 'image' || block.type === 'file') parts.push(attach(f, 'assistant', block, p))
      }
      if (parts.length) f.messages.push({ id: messageId(h.id, seq), role: 'assistant', created_at: iso(time), parts,
        model: { name: m.source.model, provider: m.source.provider }, interrupted: d.interrupted })
    } else if (type === 'tool/call' && d.turn === f.number && (f.human || f.goal) && typeof d.callId === 'string' && d.callId) {
      f.calls.delete(d.callId)
      if (imageTools.has(d.name)) f.calls.set(d.callId, { name: d.name, step: d.step, seq })
    } else if (type === 'tool/result' && d.turn === f.number && surfaceOp === 'append' && sourceEventSeqs?.length === 1 && f.calls.size) {
      const parts = imageCard(f, d, p, sourceEventSeqs[0])
      if (parts.length) f.messages.push({ id: messageId(h.id, seq), role: 'assistant', created_at: iso(time), parts })
    } else if (type === 'deliverables/presented' && d.turn === f.number && d.files.length && (f.human || f.goal)) {
      // present records mutable paths, not immutable attachment handles. No path access.
      const parts = d.files.map(() => attach(f, 'assistant', { type: 'file' }, p))
      f.messages.push({ id: messageId(h.id, seq), role: 'assistant', created_at: iso(time), parts })
    } else if (type === 'turn/end') {
      this.frame = undefined
      const kind = d.reason?.kind
      if (f.number !== d.turn || !f.messages.length || (!f.human && !f.goal) || kind === 'forked') return
      const status = kind === 'completed' ? 'completed' : ['aborted', 'interrupted', 'max-tokens'].includes(kind) ? 'interrupted' : 'failed'
      if (status === 'interrupted' && f.messages.at(-1).role === 'assistant') f.messages.at(-1).interrupted = true
      if (h.isSeeded && h.parentSession) conversation.forked_from = h.parentSession
      conversation.title = this.title
      const turn = { id: `turn:${f.seq}`, interaction_type: f.goal ? 'goal' : 'interactive', status,
        started_at: f.messages[0].created_at, ended_at: iso(time) }
      const doc = convertTurn({ conversation, turn, messages: f.messages, assets: f.assets })
      if (doc) return { doc, sources: f.sources, start: f.start }
    }
  }
}

export function* history(snapshot, policy, { from, to }) {
  const { session, inheritedEventCount: cut, events } = snapshot
  if (!main(session) || !Number.isSafeInteger(cut) || cut < 0 || cut > events.length || (!session.isSeeded && cut)) return
  if (session.isSeeded && (events[cut]?.type !== 'session/end-seed' || events[cut].data.inherited !== true)) return
  if (events.some(foreign)) return
  const fold = new TurnFold(session, policy)
  for (let i = 0; i < events.length; ++i) {
    const e = events[i]
    // Project scope depends on earlier changes even when no earlier content may be used.
    if (e.type !== 'working-directory/change' && (i < cut || e.time < from || e.time >= to)) continue
    const turn = fold.accept(e)
    if (turn && turn.start >= from && Date.parse(turn.doc.turn.started_at) >= from && e.time < to) yield turn
  }
}

export async function enqueue(sync, { doc, sources }, attachments, signal) {
  const unavailable = new Map()
  async function* openAsset(asset) {
    const { image, ref } = sources.get(asset.id)
    signal.throwIfAborted()
    try {
      if (image) yield (await attachments.readImage(ref, signal)).data
      else yield* attachments.readFileStream(ref, signal)
    } catch (err) {
      if (err.code === 'ATTACHMENT_NOT_FOUND') unavailable.set(asset.id, 'source_missing')
      else if (err.code === 'ATTACHMENT_CORRUPT') unavailable.set(asset.id, 'unsupported')
      throw err
    }
  }
  for (;;) {
    signal.throwIfAborted()
    try { return await sync.enqueue(doc, openAsset) } catch (err) {
      if (!unavailable.size) throw err
      doc = { ...doc, assets: doc.assets.map(a => unavailable.has(a.id) ? {
        id: a.id, origin: a.origin, quality: a.quality, location: { type: 'unavailable', reason: unavailable.get(a.id) },
      } : a) }
      unavailable.clear()
    }
  }
}
