// A gap can occur while the preceding seat-left event is still in flight.
// Retrying the exact claim lets the platform replay a lost acknowledgement.
const definitive = error => Number.isInteger(error?.status) &&
  error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status) &&
  error.code !== 'SPECTATOR_EVENT_OUT_OF_ORDER'

export class DuplicateStartClaims {
  constructor (runtime) {
    this.runtime = runtime
    this.attempts = new Map()
  }

  schedule (room, reply) {
    const { roomId, matchId, version, pendingStart: event } = room
    const runtime = this.runtime
    const existing = this.attempts.get(roomId)
    const prior = existing?.eventId === event.eventId ? existing : null
    if (prior?.completion || prior?.retryAt > runtime.now()) {
      if (reply) throw new Error('平台确认开局中，请稍后重试')
      return
    }
    const attempt = prior || { eventId: event.eventId, failures: 0 }
    this.attempts.set(roomId, attempt)
    // The scheduler only waits for the pending snapshot. This promise is
    // deliberately outside both the WS barrier and the room mutation queue.
    // An acknowledged or refused claim is final. On a local save failure
    // retry only the local transition while this process is alive.
    const outcome = attempt.outcome || this.claim(event).then(rejection => ({ rejection }))
    attempt.completion = Promise.resolve(outcome).then(result => runtime.serial(async () => {
      attempt.outcome = result
      const current = runtime.rooms.get(roomId)
      if (runtime.disposed || current?.phase !== 'lobby' || current.matchId !== matchId ||
          current.version < version || current.pendingStart?.eventId !== event.eventId ||
          current.pendingStart.at !== event.at || current.sequence !== event.sequence) return
      // Newer versions may include disconnects and rejoin tokens. Never
      // overwrite those facts with the snapshot that initiated the request.
      await runtime.finishStart(structuredClone(current), result.rejection, reply)
    })).then(() => {
      if (this.attempts.get(roomId) === attempt) this.attempts.delete(roomId)
    }, error => {
      attempt.completion = null
      attempt.retryAt = runtime.now() + Math.min(10000, 500 * 2 ** Math.min(attempt.failures, 5))
      attempt.failures++
      if (!runtime.disposed) reply?.('error', { message: error.message || '平台确认开局中' })
    })
    return attempt.completion
  }

  async claim (event) {
    try {
      if (this.runtime.reporter.configured) await this.runtime.reporter.claimStart(event)
      else if (process.env.NODE_ENV !== 'test') throw new Error('复式开局平台回调未配置')
      return null
    } catch (error) {
      if (definitive(error)) return error
      throw error
    }
  }
}
