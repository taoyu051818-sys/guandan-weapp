import { PlatformError, badRequest } from './errors.js'
import { verifyGameResultSignature, verifySpectatorEventSignature } from './crypto.js'
import { createPlayerRoutes } from './player-routes.js'
import { createOperationsHttpHandler } from './operations-http.js'

const jsonHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }
const success = (data) => ({ ok: true, data, error: null })
const failure = (error) => ({ ok: false, data: null, error })
const writeJson = (response, status, payload, corsOrigin) => {
  response.writeHead(status, {
    ...jsonHeaders,
    'access-control-allow-origin': corsOrigin,
    vary: 'Origin',
  })
  response.end(JSON.stringify(payload))
}
const readBody = (request, maxBytes = 1_048_576) => new Promise((resolve, reject) => {
  const chunks = []
  let size = 0
  request.on('data', chunk => {
    size += chunk.length
    if (size > maxBytes) {
      reject(badRequest('BODY_TOO_LARGE', '请求正文不能超过1MB'))
      request.destroy()
      return
    }
    chunks.push(chunk)
  })
  request.on('end', () => {
    const rawBody = Buffer.concat(chunks).toString('utf8')
    if (!rawBody) return resolve({ rawBody, body: {} })
    try { resolve({ rawBody, body: JSON.parse(rawBody) }) } catch { reject(badRequest('INVALID_JSON', '请求正文必须是有效JSON')) }
  })
  request.on('error', reject)
})
const bearer = (request) => {
  const authorization = request.headers.authorization || ''
  return authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
}

function verifyGameCallback (request, rawBody, secret, now) {
  verifyGameResultSignature({
    rawBody, signature: request.headers['x-game-signature'],
    timestamp: request.headers['x-game-timestamp'], secret, now: now(),
  })
  return String(request.headers['x-game-event-id'] || '')
}

async function acceptSpectatorCallback (request, service, gameResultSecret, spectatorEventSecret, now) {
  const { rawBody, body } = await readBody(request, 32 * 1024)
  const eventId = String(request.headers['x-spectator-event-id'] || '')
  verifySpectatorEventSignature({
    rawBody,
    signature: request.headers['x-spectator-signature'],
    timestamp: request.headers['x-spectator-timestamp'],
    secret: spectatorEventSecret,
    now: now(),
  })
  if (['game-start', 'match-ended', 'seat-left', 'room-closed'].includes(body?.type)) {
    const lifecycleId = verifyGameCallback(request, rawBody, gameResultSecret, now)
    if (lifecycleId !== eventId) throw badRequest('EVENT_ID_MISMATCH', '牌桌生命周期事件的高权限事件ID不一致')
  }
  const event = body?.type === 'game-start'
    ? await service.claimGameStart(eventId, body)
    : await service.acceptSpectatorEvent(eventId, body)
  return { event }
}

export const createPlatformHttpHandler = ({ service, operations, adminAuth, gameResultSecret, spectatorEventSecret, wxCodeVerifier, enableDevLogin = false, corsOrigin = '*', now = () => Date.now(), logger = console }) => {
  const operationsHandler = createOperationsHttpHandler({ service, operations, adminAuth, corsOrigin, logger })
  const playerRoutes = createPlayerRoutes(service)
  return async (request, response) => {
    if (await operationsHandler(request, response)) return
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'access-control-allow-origin': corsOrigin,
        'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
        'access-control-allow-headers': 'Authorization,Content-Type,Idempotency-Key,X-Game-Event-Id,X-Game-Timestamp,X-Game-Signature,X-Spectator-Event-Id,X-Spectator-Timestamp,X-Spectator-Signature',
        'access-control-max-age': '600',
      })
      response.end()
      return
    }

    try {
      const url = new URL(request.url, 'http://platform.local')
      const route = url.pathname
      const method = request.method || 'GET'
      const send = data => writeJson(response, 200, success(data), corsOrigin)
      if (method === 'GET' && route === '/api/v1/health') return send({ status: 'ok', time: now() })
      if (method === 'GET' && route === '/api/v1/capabilities') {
        return send({ contracts: { lobbyServices: 1, messages: 1, feedback: 1, matchmakingRecovery: 1 } })
      }
      if (method === 'POST' && route === '/api/v1/auth/dev-login') {
        if (!enableDevLogin) throw new PlatformError(403, 'DEV_LOGIN_DISABLED', '开发登录未启用')
        return send(await service.devLogin((await readBody(request)).body))
      }
      if (method === 'POST' && route === '/api/v1/auth/wx-login') {
        return send(await service.wxLogin((await readBody(request)).body, wxCodeVerifier))
      }
      if (method === 'POST' && route === '/api/v1/game/results') {
        const { rawBody, body } = await readBody(request)
        const eventId = verifyGameCallback(request, rawBody, gameResultSecret, now)
        return send({ result: await service.acceptGameResult(eventId, body) })
      }
      if (method === 'POST' && route === '/api/v1/game/spectator-events') {
        return send(await acceptSpectatorCallback(request, service, gameResultSecret, spectatorEventSecret, now))
      }
      return send(await playerRoutes(route, {
        method, query: url.searchParams, idempotencyKey: request.headers['idempotency-key'],
        readBody: () => readBody(request),
        requireUser: () => service.authenticate(bearer(request)),
        optionalUser: () => {
          const token = bearer(request)
          return token ? service.authenticate(token) : null
        },
      }))
    } catch (error) {
      const known = error instanceof PlatformError
      if (!known) logger.error?.('Platform API error', error)
      const status = known ? error.status : 500
      const payload = known
        ? { code: error.code, message: error.message, ...(error.details === undefined ? {} : { details: error.details }) }
        : { code: 'INTERNAL_ERROR', message: '服务暂时不可用' }
      if (!response.headersSent) writeJson(response, status, failure(payload), corsOrigin)
    }
  }
}
