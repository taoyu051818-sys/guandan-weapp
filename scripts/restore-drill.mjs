import assert from 'node:assert/strict'
import { mkdtemp, mkdir, cp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { JsonFilePlatformStore, createEmptyPlatformState } from '../work/guandan-windows-source/server/platform/storage.js'
import { JsonRoomStateStore } from '../work/guandan-windows-source/server/room-state-store.js'
import { JsonGameResultOutboxStore } from '../work/guandan-windows-source/server/platform/game-result-outbox-store.js'
import { JsonSpectatorOutboxStore } from '../work/guandan-windows-source/server/platform/spectator-outbox-store.js'
import { DuplicateRoomRuntime } from '../work/guandan-windows-source/server/duplicate-room-runtime.js'
import { duplicateEvent } from '../work/guandan-windows-source/server/duplicate-room-actions.js'
import { DUPLICATE_SEATS, dealDuplicateRound, playDuplicate } from '../work/guandan-windows-source/server/duplicate-room-model.js'
import { normalizeFriendRoomSettings } from '../work/guandan-windows-source/server/friend-room-settings.js'
import { backupNames, backupStoppedState, verifyStateBackup } from './state-backup.mjs'

assert.equal(process.argv.length, 2, 'This drill accepts no production paths; only temporary synthetic data is allowed')
const directory = await mkdtemp(join(tmpdir(), 'guandan-restore-drill-'))
const started = performance.now()
const backup = join(directory, 'backup')
const restored = join(directory, 'restored')
const paths = dir => Object.fromEntries(Object.entries(backupNames).map(([key, name]) => [key, join(dir, name)]))
const source = paths(join(directory, 'source'))
const files = paths(restored)
const lobby = roomId => ({
  roomId, matchId: 'fixture_' + roomId, settings: normalizeFriendRoomSettings({ format: 'duplicate', rounds: 2 }),
  hostUserId: roomId + '_p1', completedRounds: 0, version: 10, sequence: 0, phase: 'lobby', expiresAt: 60000,
  tables: null, history: [], scores: { red: 0, blue: 0 }, events: [], usedTickets: [],
  members: DUPLICATE_SEATS.map(seat => ({ seat, userId: roomId + '_' + seat, name: seat, connectionId: null, ready: true, bot: false })),
})
const roster = room => Object.fromEntries(room.members.map(m => [m.seat, m.userId]))
const start = room => duplicateEvent(room, { type: 'game-start', friendRoster: roster(room) }, 1000)
const makeRuntime = filePath => {
  const runtime = new DuplicateRoomRuntime({ filePath, now: () => 2000, connections: new Map(), reporter: {}, send () {} })
  clearInterval(runtime.timer)
  return runtime
}

try {
  await mkdir(join(directory, 'source'))
  const playing = lobby('765433')
  const accepted = start(playing)
  playing.startedAt = accepted.at
  dealDuplicateRound(playing, () => 0.36, 1000)
  playDuplicate(playing, playing.members[0], 'play', { cardIds: [playing.tables.A.state.players.p1.hand[0].id] }, 1100)
  playing.version++
  const waiting = lobby('765434')
  const spectator = duplicateEvent(waiting, { type: 'seat-left', playerId: 'p2', userId: 'former_p2', reason: 'left' }, 900)
  waiting.events.push(spectator)
  waiting.pendingStart = start(waiting)
  const duplicate = makeRuntime(source.duplicate)
  try {
    await duplicate.commit(playing)
    await duplicate.commit(waiting)
  } finally { await duplicate.dispose() }
  const expectedDuplicate = duplicate.store.load()
  const state = createEmptyPlatformState()
  state.users.usr_probe = { id: 'usr_probe', externalId: 'synthetic-release-probe', accountId: '12345678' }
  state.wallets.usr_probe = { userId: 'usr_probe', balance: 1234, currency: 'points' }
  state.enrollmentIdempotency['usr_probe:probe'] = { fingerprint: 'synthetic-receipt', enrollmentId: 'probe' }
  for (const room of [playing, waiting]) {
    const status = room === playing ? 'playing' : 'matched'
    state.matches[room.matchId] = {
      id: room.matchId, roomId: room.roomId, status, kind: 'friend', roomSettings: room.settings,
      participants: room.members.map(({ seat, userId }) => ({ seat, userId, status })),
    }
    state.spectatorFeeds[room.matchId] = { matchId: room.matchId, events: room === playing ? [accepted] : [] }
  }
  const store = await JsonFilePlatformStore.open(source.platform, state)
  await store.transaction(draft => { draft.wallets.usr_probe.balance = 2345 })
  const expectedPlatform = await store.read(draft => draft)
  const rooms = new JsonRoomStateStore({ filePath: source.rooms })
  await rooms.save({ rooms: [{ roomId: '765432', gameVersion: 7 }], acceptedActions: [['synthetic-request', { requestId: 1 }]], closedRoomTombstones: [] })
  const expectedRooms = rooms.load()
  const resultQueue = new JsonGameResultOutboxStore({ filePath: source.results })
  const result = { eventId: 'synthetic-result', finishedAt: 1 }
  resultQueue.add(result)
  const spectatorQueue = new JsonSpectatorOutboxStore({ filePath: source.spectators })
  spectatorQueue.add(spectator)
  spectatorQueue.setQuarantine([{ key: waiting.matchId, eventId: spectator.eventId, status: 422, since: 1500, failures: 1 }])

  // No live sockets, timers or writers may advance these snapshots during the copy.
  await rooms.whenIdle()
  await backupStoppedState(source, backup)
  await cp(backup, restored, { recursive: true, errorOnExist: true, force: false })
  const snapshots = await verifyStateBackup(restored, files)
  const recoveredStore = await JsonFilePlatformStore.open(files.platform)
  assert.deepEqual(await recoveredStore.read(draft => draft), expectedPlatform)
  assert.deepEqual(new JsonRoomStateStore({ filePath: files.rooms }).load(), expectedRooms)
  const recoveredResults = new JsonGameResultOutboxStore({ filePath: files.results })
  recoveredResults.add(result)
  assert.deepEqual(recoveredResults.pending(), [result])
  const recoveredSpectators = new JsonSpectatorOutboxStore({ filePath: files.spectators })
  recoveredSpectators.add(spectator)
  assert.deepEqual(recoveredSpectators.pending(), [spectator])
  assert.deepEqual(recoveredSpectators.quarantine, spectatorQueue.quarantine)

  const runtime = makeRuntime(files.duplicate)
  try {
    assert.deepEqual(runtime.store.load(), expectedDuplicate)
    for (const room of runtime.rooms.values()) {
      const match = snapshots.platform.matches[room.matchId]
      assert.equal(match.roomId, room.roomId)
      assert.deepEqual(roster(room), Object.fromEntries(match.participants.map(m => [m.seat, m.userId])))
      assert.ok(room.members.every(m => m.connectionId === null))
      const feed = snapshots.platform.spectatorFeeds[room.matchId]
      let sequence = feed.events.at(-1)?.sequence || 0
      for (const event of room.events) {
        assert.equal(event.sequence, ++sequence)
        assert.deepEqual(recoveredSpectators.pending().find(e => e.eventId === event.eventId), event)
      }
      if (room.pendingStart) {
        assert.equal(room.pendingStart.sequence, ++sequence)
        assert.deepEqual(room.pendingStart.friendRoster, roster(room))
        assert.equal(match.status, 'matched')
        assert.equal(room.tables, null)
      } else {
        assert.equal(match.status, 'playing')
        assert.equal(room.tables.A.state.players.p1.hand.length, 26)
        assert.equal(room.tables.B.state.players.p1.hand.length, 27)
        assert.notEqual(room.tables.A.state.revision, room.tables.B.state.revision)
      }
      assert.equal(room.sequence, sequence)
    }
  } finally { await runtime.dispose() }

  await rm(files.duplicate)
  await assert.rejects(verifyStateBackup(restored, files), /Missing snapshot: .*rooms\.json\.duplicate/)
  await writeFile(files.duplicate, '{}')
  await assert.rejects(verifyStateBackup(restored, files), /Backup hash mismatch: rooms\.json\.duplicate/)
  await writeFile(files.duplicate, await readFile(paths(backup).duplicate))
  await writeFile(files.rooms, '{}')
  await assert.rejects(verifyStateBackup(restored, files), /Backup hash mismatch: rooms\.json/)
  assert.deepEqual(await verifyStateBackup(backup, source), snapshots, 'fault injection must leave the original backup intact')
  console.log(JSON.stringify({ result: 'passed', scope: 'isolated-synthetic-storage-copy-and-restore', files: Object.keys(snapshots).length,
    elapsedMs: Math.round(performance.now() - started), checks: ['hash integrity', 'wallet and receipts', 'room snapshot',
      'duplicate A/B progress', 'pending start and sequence', 'quarantine', 'outbox retry idempotency', 'missing and corrupt files'],
    limitations: ['Not a restore from real production backup'],
  }, null, 2))
} finally { await rm(directory, { recursive: true, force: true }) }
