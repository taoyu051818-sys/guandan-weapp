import { badRequest, notFound } from './errors.js'
import { readProfileAvatar, validateProfilePatch } from './profile-avatar.js'
import { isUploadedAvatar } from './profile-upload.js'

// Resolve method and path before authenticating. A protected write must
// authenticate before consuming its body, including malformed requests.
const authenticated = handler => async (context, parameter) => {
  const user = await context.requireUser()
  return handler(user.id, context, parameter)
}
const write = handler => authenticated(async (userId, context, parameter) => {
  const { body } = await context.readBody()
  return handler(userId, body, context.idempotencyKey, parameter)
})

function profileRoutes (service) {
  const update = write(async (id, body) => {
    validateProfilePatch(body)
    return { user: await service.updateProfile(id, body) }
  })
  const avatar = authenticated(async (id, { method, readBody }) => {
    const profile = method === 'POST' ? (await readBody()).body : await service.getProfile(id)
    if (method === 'POST') validateProfilePatch(profile)
    const dataUri = isUploadedAvatar(profile.avatarUrl)
      ? await service.getUploadedAvatarImage(profile.avatarUrl) : await readProfileAvatar(profile.avatarUrl)
    return { avatarUrl: profile.avatarUrl || '', dataUri }
  })
  return {
    'GET /api/v1/profile': authenticated(async id => ({ user: await service.getProfile(id) })),
    'PATCH /api/v1/profile': update,
    'POST /api/v1/profile': update,
    'GET /api/v1/profile/avatar': avatar,
    'POST /api/v1/profile/avatar': avatar,
    'GET /api/v1/me/dashboard': authenticated(id => service.getPlayerDashboard(id)),
    'GET /api/v1/season/tasks': authenticated(id => service.listSeasonTasks(id)),
  }
}

function commerceRoutes (service) {
  return {
    'GET /api/v1/wallet': authenticated((id, { query }) => service.getWallet(id, Number(query.get('limit') || 20))),
    'GET /api/v1/products': async () => ({ products: await service.listProducts() }),
    'POST /api/v1/orders/redeem': write(async (id, body, key) => ({ order: await service.redeem(id, body, key) })),
    'POST /api/v1/merchants/apply': write(async (id, body) => ({ merchant: await service.applyMerchant(id, body) })),
    'GET /api/v1/merchants/me': authenticated(id => service.getMerchantConsole(id)),
    'POST /api/v1/merchants/stores': write(async (id, body, key) => ({ store: await service.createMerchantStore(id, body, key) })),
    'POST /api/v1/merchants/employees': write(async (id, body) => ({ employee: await service.addMerchantEmployee(id, body) })),
    'POST /api/v1/merchants/points/grant': write(async (id, body, key) => ({ grant: await service.grantMerchantPoints(id, body, key) })),
  }
}

function matchRoutes (service) {
  return {
    'POST /api/v1/friend-rooms/create': write(async (id, body) => ({ entry: await service.createFriendRoom(id, body) })),
    'POST /api/v1/friend-rooms/active': write(async (id, body) => ({ entry: await service.recoverActiveFriendRoom(id, body) })),
    'POST /api/v1/friend-rooms/join': write(async (id, body) => ({ entry: await service.joinFriendRoom(id, body) })),
    'POST /api/v1/friend-rooms/join-by-number': write(async (id, body) => ({ entry: await service.joinFriendRoomByNumber(id, body) })),
    'POST /api/v1/matches/recover': write(async (id, body) => ({ entry: await service.recoverActiveMatch(id, body) })),
    'POST /api/v1/match/join': write(async (id, body) => ({ match: await service.joinMatch(id, body) })),
    'GET /api/v1/match/active': authenticated(async id => ({ match: await service.getActiveMatch(id) })),
    'GET /api/v1/match/status': authenticated(async (id, { query }) => {
      const matchId = query.get('matchId') || ''
      if (!matchId) throw badRequest('MATCH_ID_REQUIRED', 'matchId 必填')
      return { match: await service.getMatchStatus(id, matchId) }
    }),
    'POST /api/v1/match/cancel': write(async (id, body) => {
      if (!body.matchId) throw badRequest('MATCH_ID_REQUIRED', 'matchId 必填')
      return { match: await service.cancelMatch(id, body.matchId) }
    }),
  }
}

// Keep the original single-segment matches. Decode IDs only after the
// route's authentication and body checks, preserving error precedence.
function parameterizedRoutes (service) {
  return [
    ['POST', /^\/api\/v1\/season\/tasks\/([^/]+)\/claim$/, authenticated(async (id, { idempotencyKey }, task) =>
      ({ claim: await service.claimSeasonTask(id, decodeURIComponent(task), idempotencyKey) }))],
    ['POST', /^\/api\/v1\/tournaments\/([^/]+)\/enroll$/, write(async (id, body, key, tournament) =>
      ({ enrollment: await service.enrollTournament(id, decodeURIComponent(tournament), key, body) }))],
    ['POST', /^\/api\/v1\/tournaments\/([^/]+)\/withdraw$/, authenticated((id, { idempotencyKey }, tournament) =>
      service.withdrawTournament(id, decodeURIComponent(tournament), idempotencyKey))],
    ['POST', /^\/api\/v1\/tournaments\/([^/]+)\/check-in$/, authenticated((id, _, tournament) =>
      service.checkInTournament(id, decodeURIComponent(tournament)))],
    ['GET', /^\/api\/v1\/tournaments\/([^/]+)\/state$/, authenticated((id, _, tournament) =>
      service.getTournamentState(id, decodeURIComponent(tournament)))],
    ['GET', /^\/api\/v1\/tournaments\/([^/]+)\/standings$/, async ({ optionalUser }, tournament) => {
      const user = await optionalUser()
      return service.listTournamentStandings(decodeURIComponent(tournament), user?.id)
    }],
    ['GET', /^\/api\/v1\/replays\/([^/]+)$/, authenticated(async (id, _, replay) =>
      ({ replay: await service.getReplay(id, decodeURIComponent(replay)) }))],
    ['GET', /^\/api\/v1\/spectate\/([^/]+)$/, async ({ query }, match) =>
      ({ feed: await service.getSpectatorFeed(decodeURIComponent(match), query.get('delaySeconds')) })],
  ]
}

export function createPlayerRoutes (service) {
  const routes = new Map(Object.entries({
    ...profileRoutes(service), ...commerceRoutes(service), ...matchRoutes(service),
    'GET /api/v1/tournaments': async ({ optionalUser }) => ({ tournaments: await service.listTournaments((await optionalUser())?.id) }),
    'GET /api/v1/replays': authenticated(async id => ({ replays: await service.listReplays(id) })),
    'GET /api/v1/spectate': ({ query }) => service.listSpectatorFeeds(query.get('delaySeconds')),
  }))
  const patterns = parameterizedRoutes(service)
  return (route, context) => {
    const direct = routes.get(context.method + ' ' + route)
    if (direct) return direct(context)
    for (const [method, pattern, handler] of patterns) {
      if (context.method !== method) continue
      const match = pattern.exec(route)
      if (match) return handler(context, match[1])
    }
    throw notFound('ROUTE_NOT_FOUND', '接口不存在')
  }
}
