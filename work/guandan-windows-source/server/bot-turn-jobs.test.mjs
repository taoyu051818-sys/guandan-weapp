import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { setImmediate as turn } from 'node:timers/promises'
import { createRoomBotPolicy } from './master-bot-policy.js'
import { createBotDecisionPool } from './bot-decision-pool.js'
import { createBotTurnJobs } from './bot-turn-jobs.js'
import { prepareBotPlay } from './bot-turn-pacing.js'
import { createWeAppOperationScheduler } from './weapp-operation-scheduler.js'
const require = createRequire(import.meta.url)
const { createGame, createMatchState } = require('../../../shared-core/dist')
const { createSeededRandom } = require('../../../shared-core/dist/ai/random')
const deal = mode => createMatchState({
  ...createGame(2, 'p1', undefined, createSeededRandom(2), mode),
  levelTeam: 'teamA', teamLevels: { teamA: 2, teamB: 2 }, dealerId: 'p1',
})
const make = () => {
  const room = {
    roomId: '900012', version: 7, state: deal('random'), deadlineAction: 'play',
    deadlinePlayerId: 'p1', turnDeadlineAt: 6000, trustees: { p1: true },
  }
  const rooms = new Map([[room.roomId, room]])
  const policy = createRoomBotPolicy({ seed: 2 })
  const scheduler = createWeAppOperationScheduler()
  const jobs = {
    rooms, now: () => 1000, botPolicyForRoom: () => policy,
    enqueueServerOperation: (task, label, id) => scheduler.enqueue('room:' + id, task, label),
  }
  return { room, policy, jobs, scheduler }
}

const pool = createBotDecisionPool({ size: 1, maxQueued: 1 })
try {
  for (const mode of ['random', 'no-shuffle']) {
    const state = deal(mode)
    assert.equal(state.players.p1.hand.filter(c => c.isRedJoker).length, 2)
    const input = { state, playerId: 'p1' }
    const standard = createRoomBotPolicy({ seed: 2 })
    const worker = createRoomBotPolicy({ seed: 2 })
    const publicView = worker.workerRequest(1, input)
    for (const id of ['p2', 'p3', 'p4']) {
      assert.equal(publicView.players[id].hand.length, 27)
      assert.deepEqual(Object.keys(publicView.players[id].hand), [])
    }
    for (let i = 0; i < 2; i++) {
      const output = await pool.decide(worker, input)
      assert.deepEqual(output.decision, standard.chooseCards(input))
      assert.deepEqual(output.checkpoint, standard.checkpoint())
      worker.restore(output.checkpoint)
    }
  }

  const { room, policy, jobs, scheduler } = make()
  const service = createBotTurnJobs({ ...jobs, pool })
  const done = Promise.withResolvers()
  const start = () => service.deferAutomaticPlay(room, 'p1', done.resolve)
  const order = []
  await scheduler.enqueue('room:900012', () => { assert.ok(start()); assert.ok(start()) })
  await scheduler.enqueueGlobal(() => { order.push('barrier') })
  await scheduler.enqueue('room:900013', () => { order.push('other room') })
  assert.deepEqual(order, ['barrier', 'other room'])
  assert.equal(await done.promise, true)
  assert.ok(room.pendingBotPlay.at <= room.turnDeadlineAt)
  assert.equal(start(), false)
  const saved = policy.checkpoint()
  const move = prepareBotPlay(room, 'p1', policy, { now: () => 6001 })
  assert.deepEqual(move.cards.map(c => c.id), room.pendingBotPlay.cardIds)
  assert.deepEqual(policy.checkpoint(), saved)
  await scheduler.drain()

  const input = { state: room.state, playerId: 'p1' }
  const running = pool.decide(policy, input)
  const queued = pool.decide(policy, input)
  await assert.rejects(pool.decide(policy, input), { code: 'AI_QUEUE_FULL' })
  await Promise.all([running, queued])
} finally { await pool.dispose() }

{
  const { room, jobs, policy } = make()
  const before = policy.checkpoint()
  const service = createBotTurnJobs({ ...jobs, pool: {
    async decide () { throw Object.assign(new Error('busy'), { code: 'AI_QUEUE_FULL' }) }, dispose () {},
  } })
  const done = Promise.withResolvers()
  assert.equal(service.deferAutomaticPlay(room, 'p1', done.resolve), true)
  assert.equal(await done.promise, false, 'saturation should requeue, never run a synchronous fallback')
  assert.equal(room.pendingBotPlay, undefined)
  assert.deepEqual(policy.checkpoint(), before)
  await service.dispose()
}

for (const change of [
  r => r.state.revision++, r => r.state.roundId++, r => r.turnDeadlineAt++,
  r => { delete r.trustees.p1 }, r => { r.matchEnded = true },
]) {
  const wait = Promise.withResolvers()
  const { room, jobs, policy, scheduler } = make()
  const before = policy.checkpoint()
  const service = createBotTurnJobs({ ...jobs, pool: { decide: () => wait.promise, dispose () {} } })
  let resumed = false
  service.deferAutomaticPlay(room, 'p1', () => { resumed = true })
  change(room)
  wait.resolve({ decision: [room.state.players.p1.hand[0]], elapsedMs: 20, checkpoint: before })
  await turn()
  await scheduler.drain()
  assert.equal(resumed, false)
  assert.equal(room.pendingBotPlay, undefined)
  assert.deepEqual(policy.checkpoint(), before)
  await service.dispose()
}

// Two simultaneous tables must merge into the newest room, never replace
// sibling state. Cancelling a trustee while the job runs discards its result.
for (const cancel of [true, false]) {
  const wait = Promise.withResolvers()
  const service = createBotTurnJobs({ pool: { decide: () => wait.promise, dispose () {} } })
  const state = deal('random')
  const room = {
    roomId: '900014', matchId: 'dup_14', version: 9, phase: 'playing',
    members: [{ seat: 'p1', connectionId: 'c', trustee: true }],
    tables: { A: { state, deadlineAt: 6000 }, B: { plays: 0 } },
  }
  const rooms = new Map([[room.roomId, structuredClone(room)]])
  const runtime = { rooms, now: () => 1000, serial: fn => fn(), commit: draft => rooms.set(room.roomId, draft) }
  assert.equal(service.deferDuplicate(runtime, room, 'A', 2), true)
  const live = rooms.get(room.roomId)
  live.version++
  live.tables.B.plays++
  if (cancel) live.members[0].trustee = false
  wait.resolve({ decision: [state.players.p1.hand[0]], elapsedMs: 10, checkpoint: { test: true } })
  await turn()
  const result = rooms.get(room.roomId)
  assert.equal(result.tables.B.plays, 1)
  assert.equal(Boolean(result.tables.A.pendingBotPlay), !cancel)
  assert.equal(Boolean(result.tables.A.aiCheckpoint), !cancel)
  await service.dispose()
}
console.log('Worker turns passed: double-wild parity, public inputs, bounded queue, interleaving and stale result guards')
