import assert from 'node:assert/strict'
import { SpectatorEventService } from './spectator-event-service.js'
import { createEmptyPlatformState, MemoryPlatformStore } from './storage.js'

const now = 200000
const common = { matchId: 'table', roomId: '123456', at: 120000, roundSequence: 1 }
const pass = { type: 'pass', playerId: 'p1', automatic: false }
const closed = { type: 'room-closed', reason: 'entry-timeout' }
const seatLeft = { type: 'seat-left', userId: 'u', playerId: 'p2', reason: 'kicked' }
const ended = { type: 'match-ended', reason: 'round-limit', scores: { teamA: 2, teamB: 1 }, winnerTeam: 'teamA', roundsPlayed: 3, endedAt: 120000 }
const waiting = { status: 'matched' }

async function fixture (match = {}, feed = {}) {
  const initial = createEmptyPlatformState()
  initial.matches.table = { id: 'table', roomId: common.roomId, kind: 'friend-room', status: 'playing', startedAt: 1000,
    participants: [{ userId: 'u', seat: 'p2', status: match.status || 'playing', gameTicket: 'ticket',
      claims: { jti: 'ticket-id', exp: 70 }, expiresAt: 70000 }, { userId: 'v', seat: 'p3', status: 'cancelled' }],
    roomSettings: { rounds: 3, totalTimeMinutes: 1, spectator: 'off' }, ...match }
  initial.activeMatchByUser = { u: 'table', v: 'elsewhere' }
  initial.spectatorFeeds.table = { events: [], ...feed }
  initial.gameResultByMatch.table = 'result'
  initial.replays.rpl_result = { events: [] }
  const store = new MemoryPlatformStore()
  await store.transaction(state => Object.assign(state, initial))
  let transactions = 0
  const service = new SpectatorEventService({
    store: { transaction: update => { transactions++; return store.transaction(update) } },
    now: () => now, cancelExpiredFriendRoom: () => false, cancelExpiredUnstartedMatch: () => false,
    activeFriendTickets: participant => [participant.claims],
    markMatchPlaying: (_, match, at) => { match.status = 'playing'; match.startedAt ||= at },
  })
  const snapshot = () => store.read(state => state)
  const accept = async (value, sequence = 1) => {
    const eventId = 'spectate:table:' + sequence
    const before = transactions
    try {
      return await service.accept(eventId, { ...common, eventId, sequence, ...value })
    } finally {
      assert.equal(transactions - before, 1)
    }
  }
  return { accept, snapshot }
}

for (const [value, status, setup] of [
  [seatLeft, 'matching', waiting],
  [ended, 'completed', {}],
  [{ ...ended, reason: 'time-limit', winnerTeam: null }, 'aborted', {}],
  [closed, 'aborted', waiting],
]) {
  const { accept, snapshot } = await fixture(setup)
  const result = await accept(value)
  const state = await snapshot()
  const match = state.matches.table
  const feed = state.spectatorFeeds.table
  assert.equal(match.status, status)
  assert.equal(result.duplicate, false)
  assert.equal(result.processedAt, now)
  assert.deepEqual(state.activeMatchByUser, { v: 'elsewhere' })
  assert.deepEqual(feed.events.map(e => e.sequence), [1])
  assert.deepEqual(state.replays.rpl_result.events, feed.events)
  assert.equal(match.participants[1].status, value.type === 'room-closed' ? 'aborted' : 'cancelled')
  if (value === seatLeft) {
    assert.equal(match.participants[0].gameTicket, undefined)
    assert.deepEqual(match.bannedUserIds, ['u'])
    assert.equal(result.seatRelease.revokedTicketJti, 'ticket-id')
    assert.deepEqual(result.seatRelease.revokedTickets, [{ jti: 'ticket-id', exp: 70 }])
  } else assert.equal(feed.finalSpectatorSequence, 1)
  const duplicate = await accept(value)
  assert.deepEqual(duplicate, { ...result, duplicate: true, ignored: false })
  assert.deepEqual(await snapshot(), state)
}

for (const [match, feed] of [
  [{ status: 'cancelled', cancelReason: 'entry-expired' }, { abortedAt: 1, abortReason: 'entry-timeout' }],
  [{ status: 'completed' }, { finishedAt: 1 }],
  [{ status: 'completed', kind: 'quick' }, { finishedAt: 1 }],
]) {
  const { accept, snapshot } = await fixture(match, feed)
  const first = await accept(closed)
  assert.equal(first.ignored, true)
  assert.deepEqual(await accept(closed), { ...first, duplicate: true })
  assert.deepEqual((await snapshot()).spectatorFeeds.table.events, [])
}

{
  const { accept, snapshot } = await fixture({ ...waiting, kind: 'quick', tournamentId: 't', assignmentId: 'a' })
  assert.equal((await accept(closed)).assignmentRetained, true)
  assert.deepEqual((await snapshot()).spectatorEventReceipts, {})
  const start = await accept({ type: 'game-start' })
  assert.equal(start.duplicate, false)
  assert.equal((await accept(closed)).duplicate, true)
  assert.equal((await accept(pass, 2)).sequence, 2)
  const state = await snapshot()
  assert.deepEqual(state.replays.rpl_result.events.map(e => e.type), ['game-start', 'pass'])
  assert.deepEqual(state.spectatorFeeds.table.events, state.replays.rpl_result.events)
}

for (const [value, match, feed, sequence, code] of [
  [pass, {}, {}, 2, 'SPECTATOR_EVENT_OUT_OF_ORDER'],
  [pass, {}, { abortedAt: 1 }, 1, 'SPECTATOR_FEED_ABORTED'],
  [pass, {}, { finishedAt: 1 }, 1, 'SPECTATOR_FEED_FINISHED'],
  [pass, {}, { finishedAt: common.at, finalSpectatorSequence: 1 }, 1, 'INVALID_FINAL_SPECTATOR_EVENT'],
  [pass, {}, { finishedAt: common.at, finalSpectatorSequence: 0 }, 1, 'SPECTATOR_EVENT_AFTER_FINAL'],
  [seatLeft, {}, {}, 1, 'FRIEND_SEAT_LOCKED'],
  [{ ...seatLeft, userId: 'other' }, waiting, {}, 1, 'FRIEND_SEAT_BINDING_MISMATCH'],
  [{ ...ended, winnerTeam: 'teamB' }, {}, {}, 1, 'FRIEND_MATCH_WINNER_MISMATCH'],
  [{ ...ended, reason: 'time-limit', winnerTeam: null, endedAt: 3000 }, {}, {}, 1, 'FRIEND_TIME_LIMIT_EARLY'],
]) {
  const { accept, snapshot } = await fixture(match, feed)
  const before = await snapshot()
  await assert.rejects(accept(value, sequence), { code })
  assert.deepEqual(await snapshot(), before)
}
console.log('Spectator transitions passed: receipts, close races, seats, final sequence, rollback and replay snapshots')
