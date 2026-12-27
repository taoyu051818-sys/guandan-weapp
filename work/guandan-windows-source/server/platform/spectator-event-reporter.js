import { DeliveryControl, permanentRejection } from './delivery-control.js'
import { gameResultSignature, spectatorEventSignature } from './crypto.js'
import { JsonSpectatorOutboxStore } from './spectator-outbox-store.js'
import { snapshotReportEvent, requireSpectatorAcknowledgement } from './report-event-contract.js'
import { ReportDeliveryLifetime } from './report-delivery-lifetime.js'

/**
 * 牌局服到平台的低权限公开事件写入器。
 *
 * 每个 matchId 单独串行，避免 HTTP 重试导致后一个 sequence 抢先到达；调用方只
 * 需要 fire-and-forget `enqueue()`，网络超时和平台故障不会阻塞牌局状态机。
 */
export class SpectatorEventReporter {
  constructor ({ endpoint, secret, lifecycleSecret = '', fetchImpl = globalThis.fetch, now = () => Date.now(), maxAttempts = 5, retryBaseMs = 100, retryMaxMs = 30_000, timeoutMs = 3000, outbox = null, outboxFilePath = '' }) {
    this.endpoint = endpoint
    this.secret = secret
    this.lifecycleSecret = lifecycleSecret
    this.fetchImpl = fetchImpl
    this.now = now
    this.maxAttempts = Math.max(1, Number(maxAttempts) || 1)
    this.retryBaseMs = Math.max(1, Number(retryBaseMs) || 1)
    this.retryMaxMs = Math.max(this.retryBaseMs, Number(retryMaxMs) || 30_000)
    this.timeoutMs = Math.max(100, Number(timeoutMs) || 3000)
    this.queues = new Map()
    this.lifetime = new ReportDeliveryLifetime()
    this.operationsByEventId = new Map()
    this.outbox = outbox || (outboxFilePath ? new JsonSpectatorOutboxStore({ filePath: outboxFilePath }) : null)
    this.delivery = new DeliveryControl('spectator', this.outbox, this.now)
    if (this.configured && this.outbox) this.restorePending()
  }

  get configured () { return Boolean(this.endpoint) }

  enqueue (event) {
    try { return this.stage(event) } catch (error) { return Promise.reject(error) }
  }

  /** Synchronously stages the durable record, then returns its ordered delivery promise. */
  stage (event) {
    if (!this.configured) return Promise.resolve({ skipped: true })
    event = snapshotReportEvent(event)
    const key = String(event?.matchId || '')
    this.lifetime.assertActive(key)
    if (this.outbox) {
      // A local durable-write failure is retryable. Do not poison the match's
      // network-delivery queue; the caller retains the event in its room snapshot
      // and may stage the exact event again after storage recovers.
      this.outbox.add(event)
      const existingOperation = this.operationsByEventId.get(String(event?.eventId || ''))
      if (existingOperation) return existingOperation
    }
    return this.schedule(key, event)
  }

  /**
   * Bounded, synchronous lifecycle claim. The game server must await this
   * acknowledgement before dealing; ordinary timeline delivery remains queued.
   */
  async claimStart (event) {
    if (event?.type !== 'game-start') throw new TypeError('claimStart 只接受 game-start 事件')
    if (!this.lifecycleSecret) throw new TypeError('claimStart 需要 lifecycleSecret')
    const accepted = await this.report(event, true)
    if (accepted?.lifecycleClaim?.accepted !== true) throw new Error('平台未确认牌局开始')
    return accepted
  }

  isQuarantined (event) { return this.delivery.blocked.has(event.matchId) && this.delivery.waiting.has(event.eventId) }
  deliveryStatus () { return this.delivery.status() }
  resume (eventId) {
    return Promise.all(this.delivery.release(eventId).map(event => this.enqueue(event)))
  }

  restorePending () {
    const pending = this.outbox.pending().sort((left, right) => {
      const matchOrder = String(left.matchId).localeCompare(String(right.matchId))
      return matchOrder || left.sequence - right.sequence || String(left.eventId).localeCompare(String(right.eventId))
    })
    for (const event of pending) if (!this.delivery.blocked.has(event.matchId)) this.schedule(String(event.matchId), event)
  }

  schedule (key, event) {
    event = snapshotReportEvent(event)
    this.delivery.track(event)
    const previous = this.queues.get(key) || Promise.resolve()
    // Never catch `previous` here: a stopped head must reject the rest of that
    // match queue, while a transient failure is retained and retried in place.
    const operation = previous.then(() => this.reportUntilAccepted(key, event))
    this.queues.set(key, operation)
    this.operationsByEventId.set(String(event.eventId), operation)
    void operation.finally(() => {
      if (this.queues.get(key) === operation) this.queues.delete(key)
      if (this.operationsByEventId.get(String(event.eventId)) === operation) this.operationsByEventId.delete(String(event.eventId))
    }).catch(() => {})
    return operation
  }

  whenIdle (matchId) {
    if (matchId !== undefined) return this.queues.get(String(matchId)) || Promise.resolve()
    return Promise.all([...this.queues.values()])
  }

  /** Stops one match queue and wakes an unref'ed retry wait. Primarily used during explicit room/service shutdown. */
  stop (matchId, reason = new Error('观战事件上报已停止')) {
    this.lifetime.stop(String(matchId || ''), reason)
  }

  async reportUntilAccepted (key, event) {
    this.delivery.assertOpen(key)
    let retryRound = 0
    while (true) {
      this.lifetime.assertActive(key)
      try {
        const accepted = await this.report(event, true)
        this.lifetime.assertActive(key)
        this.outbox?.remove(event.eventId)
        this.delivery.waiting.delete(event.eventId)
        return accepted
      } catch (error) {
        this.lifetime.assertActive(key)
        this.delivery.assertOpen(key)
        retryRound += 1
        const delay = Math.min(this.retryMaxMs, this.retryBaseMs * (2 ** Math.min(20, retryRound - 1)))
        await this.lifetime.wait(key, delay)
      }
    }
  }

  async report (event, queued = false) {
    if (!this.configured) return { skipped: true }
    event = snapshotReportEvent(event)
    const key = String(event.matchId || '')
    const rawBody = JSON.stringify(event)
    let lastError
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      this.lifetime.assertActive(key)
      const timestamp = String(this.now())
      try {
        const headers = {
          'content-type': 'application/json',
          'x-spectator-event-id': event.eventId,
          'x-spectator-timestamp': timestamp,
          'x-spectator-signature': spectatorEventSignature(rawBody, this.secret, timestamp),
        }
        if ((event.type === 'game-start' || event.type === 'match-ended' || event.type === 'seat-left' || event.type === 'room-closed') && this.lifecycleSecret) {
          headers['x-game-event-id'] = event.eventId
          headers['x-game-timestamp'] = timestamp
          headers['x-game-signature'] = gameResultSignature(rawBody, this.lifecycleSecret, timestamp)
        }
        return await this.lifetime.request(key, this.timeoutMs, async signal => {
          const response = await this.fetchImpl(this.endpoint, {
            method: 'POST',
            headers,
            body: rawBody,
            signal,
          })
          const payload = await response.json().catch(() => null)
          if (!response.ok || !payload?.ok) {
            const error = new Error(payload?.error?.message || `观战事件回调失败：HTTP ${response.status}`)
            error.code = payload?.error?.code
            error.status = response.status
            error.details = payload?.error?.details
            throw error
          }
          return requireSpectatorAcknowledgement(payload.data?.event, event)
        })
      } catch (error) {
        this.lifetime.assertActive(key)
        if (queued) this.delivery.failure(event, error)
        if (permanentRejection(error)) throw error
        lastError = error
        if (attempt < this.maxAttempts) {
          const delay = Math.min(2000, this.retryBaseMs * (2 ** (attempt - 1)))
          await this.lifetime.wait(key, delay)
        }
      }
    }
    throw lastError
  }
}
