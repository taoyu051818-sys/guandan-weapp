import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { JsonFilePlatformStore } from './storage.js'
import { nodeAsyncDurableFileOperations as disk } from '../durable-file.js'
import { MatchmakingService } from './matchmaking-service.js'
import { GameTicketService } from './crypto.js'
import { createInitialRating } from './rating.js'
import { FriendRoomService, friendRoomKind } from './friend-room-service.js'

const root = await mkdtemp(join(tmpdir(), 'match-polling-'))
try {
  let writes = 0, issued = 0, next = 0, time = 1800000000000
  const file = join(root, 'platform.json')
  const store = await JsonFilePlatformStore.open(file, undefined, { durableFileOperations: {
    ...disk, async writePrivateFileAndSync (...args) { writes++; await disk.writePrivateFileAndSync(...args) },
  } })
  const now = () => time
  const tickets = new GameTicketService({ now, gameEndpoint: 'ws://game.test', secret: 'synthetic-matching-test-secret-for-ticket' })
  const service = new MatchmakingService({
    store, now, createId: () => String(++next), createRoomId: () => String(800000 + ++next),
    gameTickets: { issue (claims) { issued++; return tickets.issue(claims) } },
    createEntryAttemptId: () => 'synthetic-attempt-number-' + ++next,
    ensureParticipantEntryAttemptId: p => p.entryAttemptId,
    ensurePlayerRating: (s, id) => s.playerRatings[id] ||= createInitialRating(id),
    friendRooms: Object.create(FriendRoomService.prototype),
  })
  const { matchId } = await service.join('u')
  const poll = () => service.getStatus('u', matchId)
  writes = 0
  time += 2999
  for (let i = 0; i < 5; i++) assert.equal((await poll()).status, 'matching')
  assert.equal(writes, 0, 'five unchanged polls must do no file writes')
  await assert.rejects(service.getStatus('other', matchId), e => e.status === 403)
  await assert.rejects(service.getStatus('u', 'absent'), e => e.status === 404)
  assert.equal(writes, 0)
  time++
  const [one, , two] = await Promise.all([poll(),
    assert.rejects(service.cancel('u', matchId), e => e.code === 'MATCH_ALREADY_ASSIGNED'), poll(), poll()])
  assert.equal(one.status, 'matched')
  assert.equal(one.gameTicket, two.gameTicket)
  assert.equal(issued, 1)
  assert.equal(writes, 1)
  const diskState = await JsonFilePlatformStore.open(file)
  assert.deepEqual(await diskState.read(s => s.matches[matchId].participants.map(p => p.seat)), ['p1', 'p2', 'p3', 'p4'])
  time = one.expiresAt
  assert.deepEqual((await Promise.all([poll(), poll()])).map(x => x.status), ['cancelled', 'cancelled'])
  assert.equal(writes, 2)
  const other = await service.join('v')
  const [cancel, observed] = await Promise.all([service.cancel('v', other.matchId), service.getStatus('v', other.matchId)])
  assert.equal(cancel.status, 'cancelled')
  assert.equal(observed.status, 'cancelled')
  await store.transaction(s => {
    s.matches.friend = { id: 'friend', status: 'matching', kind: friendRoomKind, participants: [], friendRoomExpiresAt: time }
  })
  writes = 0
  await poll()
  await poll()
  assert.equal(writes, 1)
  assert.equal(await store.read(s => s.matches.friend.cancelReason), 'friend-room-expired')
  assert.equal(issued, 1)
} finally { await rm(root, { recursive: true, force: true }) }
console.log('Match polling passed: zero idle writes, serialized cancellation, single ticket, bot fill and expiry')
