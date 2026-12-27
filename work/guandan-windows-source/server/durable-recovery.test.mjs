import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { nodeAsyncDurableFileOperations as disk, nodeSyncDurableFileOperations as syncDisk } from './durable-file.js'
import { JsonRoomStateStore } from './room-state-store.js'
import { GameResultService } from './platform/game-result-service.js'
import { createInitialRating } from './platform/rating.js'
import { JsonFilePlatformStore } from './platform/storage.js'
import { JsonGameResultOutboxStore } from './platform/game-result-outbox-store.js'
import { JsonSpectatorOutboxStore } from './platform/spectator-outbox-store.js'

const root = await mkdtemp(join(tmpdir(), 'guandan-directory-recovery-'))
const uncertain = error => error.code === 'DIRECTORY_SYNC_UNCONFIRMED' && error.cause?.message === 'directory offline'
try {
  let offline = false
  const ops = {
    ...disk,
    async syncDirectory (dir) {
      if (offline) throw new Error('directory offline')
      await disk.syncDirectory(dir)
    },
  }
  const path = join(root, 'platform.json')
  const store = await JsonFilePlatformStore.open(path, undefined, { durableFileOperations: ops })
  await store.transaction(s => { s.wallets.u = { balance: 10 } })
  const settle = s => {
    if (!s.gameResults.r1) { s.wallets.u.balance += 5; s.gameResults.r1 = { applied: true } }
  }
  offline = true
  const first = store.transaction(settle)
  let ran = false
  const queued = store.transaction(() => { ran = true })
  await Promise.all([assert.rejects(first, uncertain), assert.rejects(queued, /directory offline/)])
  assert.equal(ran, false, 'block even previously queued mutations while durability is uncertain')
  const balance = s => s.wallets.u.balance
  assert.equal(await store.read(balance), 15)
  assert.equal(balance(JSON.parse(await readFile(path, 'utf8'))), 15)
  offline = false
  await store.transaction(s => { s.products.other = { stock: 1 } })
  await store.transaction(settle)
  const reopened = await JsonFilePlatformStore.open(path)
  await reopened.transaction(settle)
  assert.equal(await reopened.read(balance), 15)
  assert.equal(await reopened.read(s => s.products.other.stock), 1)
  for (const phase of ['write', 'file-sync', 'rename']) {
    const fail = () => { throw new Error(phase) }
    const before = await JsonFilePlatformStore.open(path, undefined, { durableFileOperations: {
      ...disk,
      async writePrivateFileAndSync (...args) {
        if (phase === 'write') fail()
        await disk.writePrivateFileAndSync(...args)
        if (phase === 'file-sync') fail()
      },
      replace: fail,
    } })
    await assert.rejects(before.transaction(s => { s.wallets.u.balance++ }), err => err.message === phase)
    assert.equal(await before.read(balance), 15)
    assert.equal(balance(JSON.parse(await readFile(path, 'utf8'))), 15)
    assert.deepEqual(await readdir(root), ['platform.json'])
  }

  // Replay an actual four-seat settlement, including receipts, balances,
  // rating/statistics and ledger entries, across both forms of recovery.
  const resultPath = join(root, 'settlement.json')
  const database = await JsonFilePlatformStore.open(resultPath, undefined, { durableFileOperations: ops })
  const userIdsBySeat = { p1: 'a', p2: 'b', p3: 'c', p4: 'd' }
  const event = {
    eventId: 'result-1', roomId: '123456', finishedAt: 900, userIdsBySeat,
    ranking: ['p1', 'p2', 'p3', 'p4'], winnerTeam: 'teamA',
  }
  let nextId = 1
  const apply = store => new GameResultService({
    store, now: () => 1000, createId: () => 'entry-' + nextId++,
    ensurePlayerRating: (state, userId) => state.playerRatings[userId] ||= createInitialRating(userId),
  }).accept(event.eventId, event)
  await database.transaction(s => {
    for (const id of Object.values(userIdsBySeat)) {
      s.users[id] = { id, displayName: id }
      s.wallets[id] = { userId: id, balance: 0 }
    }
  })
  offline = true
  await assert.rejects(apply(database), uncertain)
  offline = false
  await database.transaction(s => { s.products.other = { stock: 1 } })
  assert.equal((await apply(database)).duplicate, true)
  const recovered = await JsonFilePlatformStore.open(resultPath)
  assert.equal((await apply(recovered)).duplicate, true)
  await recovered.read(s => {
    assert.deepEqual(Object.values(userIdsBySeat).map(id => s.wallets[id].balance), [100, 60, 30, 10])
    assert.equal(s.ledgerEntries.length, 4)
    assert.equal(Object.keys(s.gameResults).length, 1)
    assert.equal(s.products.other.stock, 1)
    for (const id of Object.values(userIdsBySeat)) {
      assert.equal(s.userStats[id].gamesPlayed, 1)
      assert.equal(s.playerRatings[id].games, 1)
    }
    return true
  })

  // Room snapshots are supplied from outside the store. Their owners may roll back a
  // rejected action. Never let a stale queued snapshot overwrite an uncertain commit.
  const filePath = join(root, 'rooms.json')
  const rooms = new JsonRoomStateStore({ filePath, durableFileOperations: ops })
  offline = true
  const good = { rooms: [{ roomId: '123456', version: 2 }], acceptedActions: [] }
  const prior = rooms.save(good)
  const stale = rooms.save({ rooms: [] })
  await Promise.all([assert.rejects(prior, uncertain), assert.rejects(stale, uncertain)])
  offline = false
  await assert.rejects(rooms.save({ rooms: [] }), uncertain)
  const fresh = new JsonRoomStateStore({ filePath })
  assert.deepEqual(fresh.load().rooms, good.rooms)
  await fresh.save(good)

  for (const Store of [JsonGameResultOutboxStore, JsonSpectatorOutboxStore]) {
    const filePath = join(root, Store.name + '.json')
    const queue = new Store({ filePath, durableFileOperations: {
      ...syncDisk,
      syncDirectory (dir) { if (offline) throw new Error('directory offline'); syncDisk.syncDirectory(dir) },
    } })
    const a = { eventId: 'a', matchId: 'm', sequence: 1 }
    const b = { eventId: 'b', matchId: 'm', sequence: 2 }
    offline = true
    assert.throws(() => queue.add(a), uncertain)
    assert.deepEqual(queue.pending(), [a])
    assert.throws(() => queue.add(a), /directory offline/)
    assert.throws(() => queue.add(b), /directory offline/)
    offline = false
    assert.equal(queue.add(a), false)
    queue.add(b)
    offline = true
    assert.throws(() => queue.remove(a.eventId), uncertain)
    assert.deepEqual(queue.pending(), [b])
    offline = false
    assert.equal(queue.remove(a.eventId), false)
    assert.deepEqual(new Store({ filePath }).pending(), [b])
  }
} finally { await rm(root, { recursive: true, force: true }) }
console.log('Durability boundaries passed: queued transactions, receipts, room recovery and both outboxes')
