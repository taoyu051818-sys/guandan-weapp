import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createPlatformHttpHandler } from './http.js'
import { gameResultSignature, spectatorEventSignature } from './crypto.js'
import { unauthorized } from './errors.js'

const time = 100000
const calls = []
const service = new Proxy({
  authenticate: async token => {
    calls.push(['authenticate', token])
    if (token !== 'valid') throw unauthorized('test')
    return { id: 'u' }
  },
}, {
  get: (target, key) => target[key] || (async (...args) => {
    calls.push([key, ...args])
    return key
  }),
})
const handler = createPlatformHttpHandler({ service, now: () => time, gameResultSecret: 'test-game',
  spectatorEventSecret: 'test-feed', corsOrigin: 'https://client.test', enableDevLogin: true })
const body = { matchId: 'm' }
async function request (method, path, { auth = true, json = JSON.stringify(body), headers = {} } = {}) {
  calls.length = 0
  const req = Object.assign(Readable.from([Buffer.from(json)]), {
    method, url: '/api/v1/' + path, headers: { ...auth && { authorization: 'Bearer valid' }, 'idempotency-key': 'key', ...headers },
  })
  const res = {
    writeHead (status, headers) { this.status = status; this.headers = headers },
    end (data) { this.body = data && JSON.parse(data) },
  }
  await handler(req, res)
  assert.equal(res.headers['access-control-allow-origin'], 'https://client.test')
  return { status: res.status, body: res.body }
}

for (const [method, path, fn, args, field] of [
  ['GET', 'profile', 'getProfile', ['u'], 'user'],
  ['GET', 'me/dashboard', 'getPlayerDashboard', ['u']],
  ['GET', 'season/tasks', 'listSeasonTasks', ['u']],
  ['POST', 'season/tasks/a%20b/claim', 'claimSeasonTask', ['u', 'a b', 'key'], 'claim'],
  ['GET', 'wallet?limit=4', 'getWallet', ['u', 4]],
  ['POST', 'orders/redeem', 'redeem', ['u', body, 'key'], 'order'],
  ['GET', 'tournaments', 'listTournaments', ['u'], 'tournaments'],
  ['POST', 'tournaments/t/enroll', 'enrollTournament', ['u', 't', 'key', body], 'enrollment'],
  ['POST', 'tournaments/t/withdraw', 'withdrawTournament', ['u', 't', 'key']],
  ['POST', 'tournaments/t/check-in', 'checkInTournament', ['u', 't']],
  ['GET', 'tournaments/t/state', 'getTournamentState', ['u', 't']],
  ['GET', 'tournaments/t/standings', 'listTournamentStandings', ['t', 'u']],
  ['GET', 'replays', 'listReplays', ['u'], 'replays'],
  ['GET', 'replays/r', 'getReplay', ['u', 'r'], 'replay'],
  ['POST', 'merchants/apply', 'applyMerchant', ['u', body], 'merchant'],
  ['GET', 'merchants/me', 'getMerchantConsole', ['u']],
  ['POST', 'merchants/stores', 'createMerchantStore', ['u', body, 'key'], 'store'],
  ['POST', 'merchants/employees', 'addMerchantEmployee', ['u', body], 'employee'],
  ['POST', 'merchants/points/grant', 'grantMerchantPoints', ['u', body, 'key'], 'grant'],
  ['POST', 'friend-rooms/create', 'createFriendRoom', ['u', body], 'entry'],
  ['POST', 'friend-rooms/active', 'recoverActiveFriendRoom', ['u', body], 'entry'],
  ['POST', 'friend-rooms/join', 'joinFriendRoom', ['u', body], 'entry'],
  ['POST', 'friend-rooms/join-by-number', 'joinFriendRoomByNumber', ['u', body], 'entry'],
  ['POST', 'matches/recover', 'recoverActiveMatch', ['u', body], 'entry'],
  ['POST', 'match/join', 'joinMatch', ['u', body], 'match'],
  ['GET', 'match/active', 'getActiveMatch', ['u'], 'match'],
  ['GET', 'match/status?matchId=m', 'getMatchStatus', ['u', 'm'], 'match'],
  ['POST', 'match/cancel', 'cancelMatch', ['u', 'm'], 'match'],
]) {
  const result = await request(method, path)
  assert.deepEqual(calls, [['authenticate', 'valid'], [fn, ...args]], path)
  assert.deepEqual(result, { status: 200, body: { ok: true, data: field ? { [field]: fn } : fn, error: null } })
}

for (const [path, fn, args] of [
  ['tournaments', 'listTournaments', [undefined]],
  ['tournaments/t/standings', 'listTournamentStandings', ['t', undefined]],
  ['products', 'listProducts', []],
  ['spectate?delaySeconds=15', 'listSpectatorFeeds', ['15']],
  ['spectate/x%20y', 'getSpectatorFeed', ['x y', null]],
]) {
  assert.equal((await request('GET', path, { auth: false })).status, 200)
  assert.deepEqual(calls, [[fn, ...args]])
}

for (const [method, path, options, expected] of [
  ['GET', 'match/active', { auth: false }, 401], ['POST', 'match/active', {}, 404],
  ['GET', 'match/status', {}, 400], ['POST', 'match/join', { auth: false, json: '{' }, 401],
  ['POST', 'match/join', { json: '{' }, 400], ['POST', 'match/status', {}, 404],
  ['GET', 'tournaments/t/state/extra', {}, 404], ['GET', 'replays/', {}, 404],
  ['OPTIONS', 'match/join', {}, 204], ['GET', 'health', {}, 200],
]) assert.equal((await request(method, path, options)).status, expected, path)

for (const type of ['game-start', 'seat-left', 'match-ended', 'room-closed', 'pass']) {
  const json = JSON.stringify({ type })
  const path = 'game/spectator-events'
  const headers = { 'x-spectator-event-id': 'event', 'x-spectator-timestamp': String(time),
    'x-spectator-signature': spectatorEventSignature(json, 'test-feed', time) }
  if (type !== 'pass') {
    assert.equal((await request('POST', path, { json, headers })).status, 401)
    assert.deepEqual(calls, [])
    Object.assign(headers, { 'x-game-event-id': 'other', 'x-game-timestamp': String(time), 'x-game-signature': gameResultSignature(json, 'test-game', time) })
    assert.equal((await request('POST', path, { json, headers })).body.error.code, 'EVENT_ID_MISMATCH')
    assert.deepEqual(calls, [])
    headers['x-game-event-id'] = 'event'
  }
  assert.equal((await request('POST', path, { json, headers })).status, 200)
  assert.deepEqual(calls, [[type === 'game-start' ? 'claimGameStart' : 'acceptSpectatorEvent', 'event', { type }]])
}
console.log('Platform routes passed: endpoint contracts, optional identity, method boundaries, errors and signed callbacks')
