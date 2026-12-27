// The event body is never modified. Only delivery metadata lives alongside
// the outbox, keyed by match for ordered feeds and by event for settlements.
export const permanentRejection = error => Number.isInteger(error?.status) &&
  error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)

const keyFor = (kind, event) => kind === 'spectator' ? event.matchId : event.eventId
const blockedError = id => Object.assign(new Error('上报已隔离，等待核对：' + id), { code: 'REPORT_QUARANTINED' })

export function validateQuarantine (kind, entries, events) {
  if (!Array.isArray(entries)) throw new Error('无效的上报隔离清单')
  const keys = new Set()
  for (const entry of entries) {
    const event = events.find(e => e.eventId === entry?.eventId)
    if (!event || keyFor(kind, event) !== entry.key || keys.has(entry.key) ||
        !Number.isSafeInteger(entry.since) || !Number.isSafeInteger(entry.failures) || entry.failures < 1 ||
        !permanentRejection(entry)) throw new Error('隔离记录与待上报事件不匹配')
    keys.add(entry.key)
  }
  return entries
}

export class DeliveryControl {
  constructor (kind, outbox, now = Date.now) {
    this.kind = kind
    this.outbox = outbox
    this.now = now
    this.blocked = new Map((outbox?.quarantine || []).map(row => [row.key, row]))
    this.waiting = new Map()
    for (const event of outbox?.pending() || []) this.track(event)
  }

  track (event) {
    const key = keyFor(this.kind, event)
    if (this.waiting.has(event.eventId)) return
    const block = this.blocked.get(key)
    const recorded = event.finishedAt ?? event.at
    this.waiting.set(event.eventId, {
      event, key, since: Number.isFinite(recorded) ? recorded : this.now(),
      failures: block?.eventId === event.eventId ? block.failures : 0,
    })
  }

  assertOpen (key) {
    const block = this.blocked.get(key)
    if (block) throw blockedError(block.eventId)
  }

  failure (event, error) {
    const item = this.waiting.get(event.eventId)
    if (!item) return
    item.failures++
    if (!permanentRejection(error)) return
    const row = {
      key: item.key, eventId: event.eventId, status: error.status,
      code: /^[A-Z0-9_]{1,80}$/.test(error.code) ? error.code : 'HTTP_REJECTED',
      since: this.now(), failures: item.failures,
    }
    this.blocked.set(item.key, row)
    // Log ids and classification only. Bodies, tickets and signatures stay private.
    console.error('REPORT_QUARANTINED', this.kind, JSON.stringify(row))
    this.outbox?.setQuarantine?.([...this.blocked.values()])
  }

  status () {
    const now = this.now()
    const pending = Array.from(this.waiting.values(), ({ event, since, failures }) => ({
      eventId: event.eventId, matchId: event.matchId, sequence: event.sequence,
      ageMs: Math.max(0, now - since), failures,
    }))
    return {
      kind: this.kind, pending, blocked: structuredClone([...this.blocked.values()]),
      oldestAgeMs: pending.reduce((max, e) => Math.max(max, e.ageMs), 0),
      failedAttempts: pending.reduce((sum, e) => sum + e.failures, 0),
    }
  }

  // Resume only after an operator has reconciled the exact failed event.
  // No skipping, renumbering, synthesizing receipts or editing payloads.
  release (eventId) {
    const item = this.waiting.get(eventId)
    if (!item || this.blocked.get(item.key)?.eventId !== eventId) throw new Error('未找到对应的隔离事件')
    const remaining = [...this.blocked.values()].filter(row => row.key !== item.key)
    this.outbox?.setQuarantine?.(remaining)
    this.blocked.delete(item.key)
    return [...this.waiting.values()].filter(row => row.key === item.key)
      .map(row => row.event).sort((a, b) => a.sequence - b.sequence)
  }
}
