import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setImmediate as turn } from 'node:timers/promises'
import { DuplicateRoomRuntime } from './duplicate-room-runtime.js'
import { DUPLICATE_SEATS } from './duplicate-room-model.js'
import { normalizeFriendRoomSettings } from './friend-room-settings.js'
import { normalizeSpectatorEvent } from './platform/spectator-domain.js'

let clock = 1000
const root = await mkdtemp(join(tmpdir(), 'guandan-start-'))
const start = { type: 'startGame', requestId: 7 }
const make = (claimStart, filePath = '') => {
  const closed = []
  const runtime = new DuplicateRoomRuntime({
    now: () => clock, random: () => 0.3, connections: new Map(), filePath,
    send: (c, type, p) => c.packets.push({ type, ...p }),
    reporter: { configured: true, claimStart, enqueue: async event => {
      closed.push(normalizeSpectatorEvent(event.eventId, event, clock))
    } },
  })
  clearInterval(runtime.timer)
  const add = roomId => {
    const seats = DUPLICATE_SEATS.map(seat => {
      const c = { roomId, duplicateRoomId: roomId, id: roomId + seat, packets: [] }
      runtime.connections.set(c.id, c)
      return c
    })
    runtime.rooms.set(roomId, {
      roomId, matchId: 'match_' + roomId, hostUserId: 'u_p1', phase: 'lobby', version: 8,
      settings: normalizeFriendRoomSettings({ format: 'duplicate' }),
      expiresAt: clock + 100, completedRounds: 0, sequence: 0, events: [], tables: null,
      scores: { red: 0, blue: 0 }, history: [], usedTickets: [],
      members: DUPLICATE_SEATS.map((seat, i) => ({
        seat, userId: 'u_' + seat, ready: true, name: seat, connectionId: seats[i].id, bot: false,
      })),
    })
    return seats
  }
  const tick = () => runtime.serial(() => runtime.tick())
  const settle = async () => { await turn(); await runtime.queue; await turn(); await runtime.queue }
  return { runtime, closed, add, tick, settle }
}

const a = '927111'
const b = '927112'
const denied = () => Object.assign(new Error('platform refused'), { status: 409 })
try {
  let calls = 0
  const rejected = make(async () => { calls++; clock += 250; throw denied() })
  const seats = rejected.add(a)
  await rejected.runtime.handle(seats[0], start)
  for (let i = 0; i < 3; i++) await rejected.tick()
  await rejected.settle()
  const closedRoom = rejected.runtime.rooms.get(a)
  assert.equal(closedRoom.phase, 'closed')
  assert.equal(closedRoom.pendingStart, null)
  assert.equal(closedRoom.tables, null)
  assert.equal(calls, 1)
  assert.deepEqual(rejected.closed.map(e => [e.type, e.sequence, e.reason]), [['room-closed', 1, 'start-rejected']])
  for (const c of seats) {
    assert.equal(c.roomId, null)
    assert.equal(c.duplicateRoomId, null)
    assert.equal(c.packets.filter(p => p.type === 'roomDissolved' && p.reason === 'start-rejected').length, 1)
    assert.ok(!c.packets.some(p => p.type === 'actionAccepted'))
  }
  await rejected.runtime.dispose()

  const slow = Promise.withResolvers()
  const claims = []
  const two = make(async event => { claims.push(event); if (event.roomId === a) await slow.promise })
  const [host, guest] = two.add(a)
  const [second] = two.add(b)
  const pending = await two.runtime.dispatch(host, start)
  await two.tick()
  await two.tick()
  await two.runtime.disconnected(guest)
  await two.runtime.handle(second, start)
  const state = two.runtime.rooms.get(b).tables.A.state
  await two.runtime.handle(second, { type: 'play', requestId: 8, payload: { cardIds: [state.players.p1.hand[0].id] } })
  assert.equal(two.runtime.rooms.get(b).tables.A.state.players.p1.hand.length, 26)
  assert.equal(two.runtime.rooms.get(a).tables, null)
  assert.equal(claims.length, 2)
  clock += 200
  slow.resolve()
  await pending.completion
  const played = two.runtime.rooms.get(a)
  assert.equal(played.phase, 'playing')
  assert.equal(played.members[1].connectionId, null)
  assert.equal(played.members[1].trustee, true)
  assert.equal(played.version, 10)
  assert.deepEqual(played.tables.A.state.players.p1.hand, played.tables.B.state.players.p1.hand)
  await two.runtime.handle(host, start)
  assert.equal(claims.length, 2)
  assert.deepEqual(two.runtime.rooms.get(a).tables, played.tables)
  assert.equal(host.packets.filter(p => p.requestId === 7 && p.type === 'actionAccepted').length, 2)
  await two.runtime.dispose()

  // Lost response after platform acceptance. Even past expiry, only replay
  // the original claim. A restarted runtime must never mint a second event.
  const file = join(root, 'rooms.json')
  const replay = []
  const lost = make(async e => { replay.push(e); throw new Error('timeout') }, file)
  await lost.runtime.handle(lost.add(a)[0], start)
  for (let i = 0; i < 4; i++) await lost.tick()
  assert.equal(replay.length, 1)
  assert.equal(lost.runtime.rooms.get(a).tables, null)
  await lost.runtime.dispose()
  clock += 2000
  const retry = make(async e => { replay.push(e) }, file)
  await retry.tick()
  await retry.settle()
  assert.deepEqual(replay, [replay[0], replay[0]])
  assert.equal(retry.runtime.rooms.get(a).phase, 'playing')
  assert.equal(retry.runtime.rooms.get(a).tables.B.state.roundId, 1)
  assert.equal(retry.closed.length, 0)
  await retry.runtime.dispose()

  for (const error of [{ status: 408 }, { status: 429 }, { status: 503 },
    { status: 409, code: 'SPECTATOR_EVENT_OUT_OF_ORDER' }]) {
    const attempts = []
    const flaky = make(async e => { attempts.push(e); if (attempts.length === 1) throw Object.assign(new Error('retry'), error) })
    await flaky.runtime.handle(flaky.add(a)[0], start)
    assert.equal(flaky.runtime.rooms.get(a).phase, 'lobby')
    clock += 10000
    await flaky.tick()
    await flaky.settle()
    assert.deepEqual(attempts, [attempts[0], attempts[0]])
    assert.equal(flaky.runtime.rooms.get(a).phase, 'playing')
    await flaky.runtime.dispose()
  }

  const restoredFile = join(root, 'refused.json')
  const interrupted = make(async () => { throw new Error('timeout') }, restoredFile)
  await interrupted.runtime.handle(interrupted.add(a)[0], start)
  await interrupted.runtime.dispose()
  clock += 2000
  const restored = make(async () => { throw denied() }, restoredFile)
  await restored.tick()
  await restored.settle()
  assert.equal(restored.runtime.rooms.get(a).phase, 'closed')
  assert.equal(restored.closed[0].reason, 'start-rejected')
  await restored.runtime.dispose()

  // Never release a connection, publish a deal or acknowledge a new state
  // until that state has been persisted.
  for (const reject of [true, false]) {
    let attempts = 0
    const failed = make(async () => { attempts++; if (reject) throw denied() })
    const [owner] = failed.add(a)
    let saves = 0
    failed.runtime.store.save = async () => { if (++saves === 2) throw new Error('offline') }
    await failed.runtime.handle(owner, start)
    assert.equal(failed.runtime.rooms.get(a).phase, 'lobby')
    assert.equal(owner.roomId, a)
    assert.ok(!owner.packets.some(p => p.state || p.type === 'actionAccepted'))
    assert.equal(failed.closed.length, 0)
    clock += 2000
    await failed.tick()
    await failed.settle()
    assert.equal(attempts, 1)
    assert.equal(failed.runtime.rooms.get(a).phase, reject ? 'closed' : 'playing')
    await failed.runtime.dispose()
  }

  const stopped = Promise.withResolvers()
  const closing = make(async () => stopped.promise)
  const waiting = await closing.runtime.dispatch(closing.add(a)[0], start)
  await closing.runtime.dispose()
  stopped.resolve()
  await waiting.completion
  assert.equal(closing.runtime.rooms.get(a).tables, null)

  const late = Promise.withResolvers()
  const stale = make(async () => late.promise)
  const delayed = await stale.runtime.dispatch(stale.add(a)[0], start)
  stale.add(a)
  late.resolve()
  await delayed.completion
  assert.equal(stale.runtime.rooms.get(a).tables, null)
  await stale.runtime.dispose()
} finally { await rm(root, { recursive: true, force: true }) }
console.log('Duplicate lifecycle passed: rejection, release, interleaving, stale replies, retries and restart')
