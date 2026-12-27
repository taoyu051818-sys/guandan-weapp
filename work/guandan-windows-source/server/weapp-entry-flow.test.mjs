import assert from 'node:assert/strict'
import { createEntryCommandHandler } from './weapp-entry-command-handler.js'

const roomId = '123456'
const ids = ['p1', 'p2', 'p3', 'p4']
const claims = { jti: 'next', sub: 'user', seat: 'p2', purpose: 'rejoin', entryAttemptId: 'attempt', exp: 90 }
const createRoom = () => ({
  roomId, version: 4, state: { revision: 8 }, ticketBound: true, seats: {}, resumeTokens: { p1: 'host', p2: 'old' },
  userIdsBySeat: { p2: 'user' }, ticketJtisBySeat: { p2: 'prev' }, ticketExpiresAtBySeat: { p2: 70 }, lobbyReady: {},
})
function fixture (room, overrides = {}) {
  const trace = []
  const note = name => () => { trace.push(name) }
  const rooms = new Map(room ? [[roomId, room]] : [])
  const acceptedActions = new Map()
  const connection = { id: 'client', acceptedCacheKeys: new Map() }
  const sent = []
  const record = (type, payload) => sent.push([type, structuredClone(payload)])
  const handler = createEntryCommandHandler({
    ids, rooms, acceptedActions, maxRooms: 5, entryConflictFor: () => null,
    inspectEntryTicket: payload => ({ claims: payload.ticket || null, consumed: false }),
    normalizeEntryAttemptId: value => value || null, playerIn: r => ids.find(id => r.seats[id] === connection.id),
    ticketBlockedByClosedRoom: () => false, pendingSeatReleaseFor: () => false, ticketMatchesRoom: () => true,
    ensureTicketBindings: note('bindings'), isBotPlayer: () => false, seatHasAnotherActiveConnection: () => false,
    reserveAccepted: () => { trace.push('reserve'); return true }, releaseAccepted: note('release'),
    actionFingerprint: (type, payload) => JSON.stringify([type, payload]),
    gameTicketVerifier: { consume: note('consume') }, sameToken: (a, b) => a === b,
    createResumeToken: () => 'new', rotateAcceptedActionIdentity: note('rotate'), revokePreviousSeatTicket: note('revoke'),
    restoreOfflineDissolveVote: () => true, clearHostExpiry: note('host'), clearEmptyRoomExpiry: note('empty'),
    entryPayloadFor: (r, id) => ({ roomId, myPlayerId: id, resumeToken: r.resumeTokens[id] }),
    rememberAccepted: (key, fingerprint, response, messageType) => {
      trace.push('remember')
      acceptedActions.set(key, { fingerprint, response, messageType })
    },
    commitRuntimeState: note('commit'), stagePendingSideEffects: note('stage'),
    send: (_, type, payload) => { trace.push(type); record(type, payload) },
    publishRoomMembers: note('members'), publishDissolveVote: note('vote'), publishState: note('state'),
    scheduleEntryDeadline: note('deadline'), scheduleGameStartClaim: note('claim'), publishGameStartPending: note('pending'),
    createRoomRecord: () => ({ ...createRoom(), state: null, resumeTokens: {}, ticketBound: false }),
    autoStartMatchedRoom: note('start'), broadcastRooms: note('broadcast'), seatIsOccupied: () => false,
    ensureLobbyMetadata: note('lobby'), ...overrides,
  })
  const run = async (type, payload, requestId = 5) => {
    await handler({ type, payload: { roomId, ...payload }, connection, requestId, reply: record })
    return sent.at(-1)
  }
  return { run, trace, rooms, acceptedActions, connection }
}

const recovery = { ticket: claims, entryAttemptId: claims.entryAttemptId }
const local = { myPlayerId: 'p1', resumeToken: 'host' }
for (const [type, payload, setup, overrides, error] of [
  ['joinRoom', { roomId: 'bad' }, {}, {}, '房间号无效'],
  ['createRoom', recovery, {}, {}, 'RECOVERY_TICKET_REQUIRES_JOIN'],
  ['joinRoom', { ...recovery, entryAttemptId: 'different' }, {}, {}, 'ENTRY_ATTEMPT_MISMATCH'],
  ['joinRoom', recovery, { revokedTicketJtis: [{ jti: claims.jti }] }, {}, 'FRIEND_ROOM_TICKET_REVOKED'],
  ['joinRoom', recovery, {}, { pendingSeatReleaseFor: () => true }, 'FRIEND_SEAT_RELEASE_PENDING'],
  ['joinRoom', recovery, { state: null }, {}, 'RECOVERY_NOT_AVAILABLE'],
  ['joinRoom', recovery, { userIdsBySeat: { p2: 'different' } }, {}, 'RECOVERY_BINDING_MISMATCH'],
  ['joinRoom', recovery, { ticketJtisBySeat: { p2: claims.jti } }, {}, 'RECOVERY_TICKET_USED'],
  ['joinRoom', recovery, {}, { seatHasAnotherActiveConnection: () => true }, 'SEAT_ALREADY_CONNECTED'],
  ['rejoinRoom', local, {}, { isBotPlayer: () => true }, '该席位当前由机器人占用'],
  ['rejoinRoom', { ...local, resumeToken: 'wrong' }, {}, {}, '重连凭证无效'],
]) {
  const room = Object.assign(createRoom(), setup)
  const before = structuredClone(room)
  const { run, trace, acceptedActions } = fixture(room, overrides)
  const [kind, reason] = await run(type, payload)
  assert.equal(kind, 'error')
  assert.equal(reason.code || reason.message, error)
  assert.deepEqual(room, before)
  assert.equal(acceptedActions.size, 0)
  assert.equal(trace.includes('consume') || trace.includes('commit'), false)
  assert.equal(trace.includes('reserve'), trace.includes('release'))
}

for (const [type, payload, seat, setup, expected] of [
  ['rejoinRoom', local, 'p1', {}, ['rotate', 'empty', 'host']],
  ['joinRoom', recovery, 'p2', {}, ['bindings', 'consume', 'revoke', 'rotate', 'empty']],
  ['joinRoom', recovery, 'p2', { state: null, pendingGameStartEvent: { sequence: 2 } }, ['bindings', 'consume', 'revoke', 'rotate', 'empty']],
]) {
  const room = Object.assign(createRoom(), setup)
  const { run, trace, connection, acceptedActions } = fixture(room)
  const response = await run(type, payload)
  assert.deepEqual(response, ['roomRejoined', { requestId: 5, roomId, myPlayerId: seat, resumeToken: 'new' }])
  assert.deepEqual(trace, ['reserve', ...expected, 'remember', 'commit', 'stage', 'roomRejoined',
    ...(!room.state ? ['deadline', 'claim'] : []), 'members', 'vote',
    ...(type === 'joinRoom' ? [room.state ? 'state' : 'pending'] : []), 'release'])
  assert.equal(connection.roomId, roomId)
  assert.equal(room.version, 5)
  assert.equal(room.seats[seat], connection.id)
  if (type === 'joinRoom') assert.equal(room.ticketJtisBySeat[seat], claims.jti)
  const before = structuredClone(room)
  trace.length = 0
  assert.deepEqual(await run(type, payload), response)
  assert.deepEqual(room, before)
  assert.deepEqual(trace, ['empty', 'commit', 'stage', 'roomRejoined', 'members', 'vote', ...(room.state ? ['state'] : ['deadline', 'claim'])])
  assert.equal(acceptedActions.size, 1)
  assert.equal((await run(type, { ...payload, extra: true }))[1].code, 'IDEMPOTENCY_CONFLICT')
}

for (const type of ['createRoom', 'joinRoom']) {
  const room = type === 'joinRoom' ? { ...createRoom(), state: null, ticketBound: false, resumeTokens: {} } : null
  const { run, trace, rooms } = fixture(room)
  const first = await run(type, {})
  assert.equal(first[0], type === 'createRoom' ? 'roomCreated' : 'roomJoined')
  const snapshot = structuredClone(rooms.get(roomId))
  assert.deepEqual(await run(type, {}), first)
  assert.deepEqual(rooms.get(roomId), snapshot)
  assert.equal(trace.filter(item => item === 'consume').length, 1)
  assert.ok(trace.indexOf('commit') < trace.indexOf(first[0]))
}

// Exercise the setting that crosses the preflight/creation boundary. The
// signed configuration wins, and strict validation must precede reservation.
for (const [ticketSettings, requested, expected] of [
  [{ rounds: 8 }, { rounds: 4 }, 8],
  [{ rounds: 99 }, { rounds: 4 }, null],
  [null, { rounds: 99 }, null],
]) {
  const ticket = ticketSettings && { ...claims, seat: 'p1', purpose: 'join', roomKind: 'friend', roomSettings: ticketSettings }
  const { run, rooms, trace } = fixture(null, {
    createRoomRecord: ({ roomSettings }) => ({ ...createRoom(), state: null, roomSettings }),
    entryKindForClaims: () => 'friend', entryDeadlineForClaims: () => 5000,
  })
  const [kind, response] = await run('createRoom', { ticket, entryAttemptId: 'attempt', roomSettings: requested })
  if (expected === null) {
    assert.equal(kind, 'error')
    assert.match(response.message, /好友房设置无效/)
    assert.equal(rooms.size, 0)
    assert.deepEqual(trace, [])
  } else {
    assert.equal(kind, 'roomCreated')
    assert.equal(rooms.get(roomId).roomSettings.rounds, expected)
  }
}
console.log('Entry flows passed: rejection, reservation, host, join, local and signed recovery, replay and publication order')
