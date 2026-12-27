import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setImmediate as turn } from 'node:timers/promises'
import { GameResultReporter } from './result-reporter.js'
import { SpectatorEventReporter } from './spectator-event-reporter.js'

const root = await mkdtemp(join(tmpdir(), 'quarantine-'))
const cli = fileURLToPath(new URL('../../../../scripts/report-queue.mjs', import.meta.url))
const inspect = (...args) => JSON.parse(execFileSync(process.execPath, [cli, ...args], { encoding: 'utf8', stdio: 'pipe' }))
const event = (matchId, sequence) => ({ eventId: matchId + sequence, matchId, sequence, at: 700, content: 'not-for-logs' })
const ok = e => ({ ok: true, status: 200, json: async () => {
  const ack = { eventId: e.eventId, matchId: e.matchId, sequence: e.sequence, accepted: true, duplicate: true }
  return { ok: true, data: { event: ack, result: ack } }
} })
const response = status => ({ ok: false, status, json: async () => ({ ok: false, error: { code: 'REJECTED', message: 'not-for-logs' } }) })
const options = { endpoint: 'https://callback.invalid', secret: 'test-only', now: () => 1000,
  maxAttempts: 3, retryBaseMs: 1, retryMaxMs: 2, timeoutMs: 100 }
const watchdog = setTimeout(() => { throw Error('delivery tests timed out') }, 10000)
try {
  for (const status of [422, 409]) {
    const file = join(root, status + '.json')
    const calls = []
    let reject = true
    const create = () => new SpectatorEventReporter({ ...options, outboxFilePath: file, async fetchImpl (_, { body }) {
      const e = JSON.parse(body)
      calls.push(e.eventId)
      return e.eventId === 'a1' && reject ? response(status) : ok(e)
    } })
    const reporter = create()
    const result = await Promise.allSettled([reporter.enqueue(event('a', 1)), reporter.enqueue(event('a', 2)), reporter.enqueue(event('b', 1))])
    assert.deepEqual(result.map(r => r.status), ['rejected', 'rejected', 'fulfilled'])
    assert.deepEqual(calls, ['a1', 'b1'])
    await assert.rejects(reporter.enqueue(event('a', 3)), { code: 'REPORT_QUARANTINED' })
    assert.equal(reporter.deliveryStatus().blocked[0].status, status)
    assert.equal(reporter.deliveryStatus().oldestAgeMs, 300)
    assert.equal(reporter.deliveryStatus().failedAttempts, 1)
    reporter.stop('a')
    const original = await readFile(file, 'utf8')
    assert.deepEqual(JSON.parse(original).events, [event('a', 1), event('a', 2), event('a', 3)])
    const summary = inspect('status', 'spectator', file)
    assert.equal(summary.blocked[0].eventId, 'a1')
    assert.ok(!JSON.stringify(summary).includes('not-for-logs'))
    assert.throws(() => inspect('resume', 'spectator', file, 'a2', '--writer-stopped'))
    assert.equal(await readFile(file, 'utf8'), original)
    const rebooted = create()
    await turn()
    assert.deepEqual(calls, ['a1', 'b1'])
    reject = false
    let live = rebooted
    if (status === 422) await rebooted.resume('a1')
    else {
      rebooted.stop('a')
      inspect('resume', 'spectator', file, 'a1', '--writer-stopped')
      live = create()
      await live.whenIdle('a')
    }
    assert.deepEqual(calls, ['a1', 'b1', 'a1', 'a2', 'a3'])
    assert.deepEqual(live.outbox.pending(), [])
    assert.deepEqual(live.deliveryStatus().blocked, [])
    assert.equal(live.deliveryStatus().pending.length, 0)
  }

  for (const Reporter of [GameResultReporter, SpectatorEventReporter]) {
    let count = 0
    const worker = new Reporter({ ...options, outboxFilePath: join(root, Reporter.name), async fetchImpl (_, { body }) {
      count++
      if (count === 1) return response(429)
      if (count === 2) return new Promise(() => {})
      if (count === 3) return response(503)
      return ok(JSON.parse(body))
    } })
    await worker.enqueue(event('transient', 1))
    assert.equal(count, 4)
    assert.deepEqual(worker.deliveryStatus().blocked, [])
    assert.deepEqual(worker.outbox.pending(), [])
  }

  let reject = true
  const file = join(root, 'results.json')
  const calls = []
  const results = () => new GameResultReporter({ ...options, outboxFilePath: file, async fetchImpl (_, { body }) {
    const e = JSON.parse(body)
    calls.push(e.eventId)
    return e.eventId === 'r1' && reject ? response(409) : ok(e)
  } })
  const one = results()
  await assert.rejects(one.enqueue(event('r', 1)), { code: 'REPORT_QUARANTINED' })
  await one.enqueue(event('other', 1))
  one.stop()
  const two = results()
  await turn()
  assert.deepEqual(calls, ['r1', 'other1'])
  reject = false
  await two.resume('r1')
  assert.deepEqual(calls, ['r1', 'other1', 'r1'])
  assert.deepEqual(two.outbox.pending(), [])
} finally { clearTimeout(watchdog); await rm(root, { recursive: true, force: true }) }
console.log('Durable quarantine, exact replay, isolation, idempotent ACK, timeout and throttling passed')
