import { friendHost, friendAdmissionSeat, vacateBot, registerRoomMember } from './friend-room-members.js'
import { inspectRoomEntry } from './weapp-entry-checks.js'

export const ENTRY_COMMAND_TYPES = ['createRoom', 'joinRoom', 'rejoinRoom']

async function replayEntryResponse (context, entry, dependencies) {
  const { type, payload, connection, requestId, reply } = context
  const { entryCacheKey, room, replaySeat: playerId } = entry
  const { acceptedActions, actionFingerprint, sameToken, seatHasAnotherActiveConnection,
    clearEmptyRoomExpiry, restoreOfflineDissolveVote, commitRuntimeState, stagePendingSideEffects,
    send, publishRoomMembers, publishDissolveVote, publishState, scheduleEntryDeadline, scheduleGameStartClaim } = dependencies
  if (!entryCacheKey) return false
  const previous = acceptedActions.get(entryCacheKey)
  if (!previous) return false
  if (previous.fingerprint !== actionFingerprint(type, payload)) {
    reply('error', { code: 'IDEMPOTENCY_CONFLICT', message: '同一个 requestId 不能用于不同动作' })
    return true
  }
  if (previous.pendingDurability) {
    try { await commitRuntimeState() } catch {
      reply('error', { code: 'PERSISTENCE_UNAVAILABLE', message: '入桌结果尚未安全落盘，请稍后用相同 requestId 重试' })
      return true
    }
  }
  if (!room || previous.response?.roomId !== room.roomId || previous.response?.myPlayerId !== playerId) {
    reply('error', { message: '幂等入桌响应对应的房间已不存在' })
    return true
  }
  if (!sameToken(room.resumeTokens[playerId], previous.response.resumeToken)) {
    reply('error', { message: '幂等入桌响应已被后续会话替代' })
    return true
  }
  if (seatHasAnotherActiveConnection(room, playerId, connection)) {
    reply('error', { message: '该席位已被另一个活动连接占用' })
    return true
  }
  const sameConnection = room.seats[playerId] === connection.id
  room.seats[playerId] = connection.id
  registerRoomMember(room, playerId)
  connection.roomId = room.roomId
  clearEmptyRoomExpiry(room.roomId)
  const restoredDissolveVote = restoreOfflineDissolveVote(room, playerId)
  if (!sameConnection) room.version += 1
  connection.acceptedCacheKeys.set(requestId, entryCacheKey)
  await commitRuntimeState()
  stagePendingSideEffects(room)
  send(connection, previous.messageType, previous.response)
  publishRoomMembers(room)
  if (restoredDissolveVote) publishDissolveVote(room)
  if (room.state) publishState(room)
  else if (room.ticketBound) { scheduleEntryDeadline(room); scheduleGameStartClaim(room) }
  return true
}

async function acceptEntryResponse (context, entryCacheKey, dependencies, room, playerId, messageType) {
  const { type, payload, connection, requestId } = context
  const { entryPayloadFor, rememberAccepted, actionFingerprint, commitRuntimeState, stagePendingSideEffects,
    send, scheduleEntryDeadline, scheduleGameStartClaim } = dependencies
  const response = { requestId, ...entryPayloadFor(room, playerId) }
  rememberAccepted(entryCacheKey, actionFingerprint(type, payload), response, messageType)
  if (entryCacheKey) connection.acceptedCacheKeys.set(requestId, entryCacheKey)
  await commitRuntimeState()
  stagePendingSideEffects(room)
  send(connection, messageType, response)
  if (room.ticketBound && !room.state) { scheduleEntryDeadline(room); scheduleGameStartClaim(room) }
}

function bindTicket (room, myPlayerId, claims, { entryKindForClaims, revokePreviousSeatTicket, entryDeadlineForClaims }) {
  if (!claims) return
  room.ticketBound = true
  room.entryKind = entryKindForClaims(claims)
  room.matchId = claims.matchId
  room.userIdsBySeat[myPlayerId] = claims.sub
  revokePreviousSeatTicket(room, myPlayerId, claims.jti)
  room.ticketJtisBySeat[myPlayerId] = claims.jti
  room.ticketExpiresAtBySeat[myPlayerId] = claims.exp
  room.entryDeadlineAt = claims.roomKind === 'friend' ? entryDeadlineForClaims(claims) : Math.max(Number(room.entryDeadlineAt) || 0, entryDeadlineForClaims(claims))
}

async function enterAsHost ({ payload, connection, reply }, entry, dependencies, accept) {
  const { roomId, claims, ticketStatus, requestedRoomSettings } = entry
  let { room } = entry
  const { rooms, ticketMatchesRoom, ensureTicketBindings, seatHasAnotherActiveConnection,
    createRoomRecord, gameTicketVerifier, createResumeToken, clearHostExpiry, clearEmptyRoomExpiry,
    armMatchDuration, armTurnDeadline, autoStartMatchedRoom, broadcastRooms } = dependencies
  const hostSeat = room?.friendMembers?.find(m => m.userId === claims?.sub)?.seat || 'p1'
  if (ticketStatus.consumed || (claims && room?.ticketJtisBySeat?.[hostSeat] === claims.jti)) return reply('error', { code: 'GAME_TICKET_USED', message: '入桌票据已使用；请使用恢复票据或本地重连凭证' })
  let createdRoom = false
  if (room) {
    if (!claims || !room.ticketBound || !ticketMatchesRoom(room, claims)) return reply('error', { message: '房间号已存在' })
    if (room.state || room.pendingGameStartEvent) return reply('error', { code: 'RECOVERY_TICKET_REQUIRED', message: '对局已经开始，请使用恢复票据或本地重连凭证' })
    ensureTicketBindings(room)
    if (seatHasAnotherActiveConnection(room, hostSeat, connection)) return reply('error', { message: '房主席位已被占用' })
    if (room.userIdsBySeat[hostSeat] && room.userIdsBySeat[hostSeat] !== claims.sub) return reply('error', { message: '房主席位已绑定其他用户' })
  } else {
    room = createRoomRecord({
      roomId,
      hostName: String(payload.hostName || '玩家').trim().slice(0, 24) || '玩家',
      hostConnectionId: connection.id,
      ticketClaims: claims,
      roomSettings: requestedRoomSettings,
    })
    rooms.set(roomId, room)
    createdRoom = true
  }
  try { gameTicketVerifier.consume(claims) } catch (error) {
    if (createdRoom) rooms.delete(roomId)
    return reply('error', { message: error instanceof Error ? error.message : '入桌票据已使用' })
  }
  room.hostName = String(payload.hostName || '玩家').trim().slice(0, 24) || '玩家'
  room.seats[hostSeat] = connection.id
  room.resumeTokens[hostSeat] ||= createResumeToken()
  bindTicket(room, hostSeat, claims, dependencies)
  clearHostExpiry(roomId)
  clearEmptyRoomExpiry(roomId)
  connection.roomId = roomId
  if (room.state && !room.matchStartedAt) { room.matchStartedAt = Date.now(); armMatchDuration(room); armTurnDeadline(room, { publish: false }) }
  autoStartMatchedRoom(room)
  const joiningGuests = !createdRoom && room.entryKind === 'friend'
  if (joiningGuests) room.version++
  await accept(room, hostSeat, 'roomCreated')
  if (joiningGuests) dependencies.publishRoomMembers(room)
  broadcastRooms()
}

async function rejoinWithToken ({ payload, connection, reply }, { room, roomId }, dependencies, accept) {
  const { isBotPlayer, sameToken, seatHasAnotherActiveConnection, createResumeToken, rotateAcceptedActionIdentity,
    clearEmptyRoomExpiry, restoreOfflineDissolveVote, clearHostExpiry, publishRoomMembers, publishDissolveVote } = dependencies
  const myPlayerId = room.friendMembers?.find(m => sameToken(m.resumeToken, payload.resumeToken))?.seat || payload.myPlayerId
  if (isBotPlayer(room, myPlayerId)) return reply('error', { message: '该席位当前由机器人占用' })
  if (!sameToken(room.resumeTokens[myPlayerId], payload.resumeToken)) return reply('error', { message: '重连凭证无效' })
  if (seatHasAnotherActiveConnection(room, myPlayerId, connection)) return reply('error', { message: '该席位已被另一个活动连接占用' })
  const nextResumeToken = createResumeToken()
  rotateAcceptedActionIdentity(room.resumeTokens[myPlayerId], nextResumeToken, room)
  room.resumeTokens[myPlayerId] = nextResumeToken
  room.seats[myPlayerId] = connection.id
  room.version += 1
  connection.roomId = roomId
  clearEmptyRoomExpiry(roomId)
  const restoredDissolveVote = restoreOfflineDissolveVote(room, myPlayerId)
  if ((friendHost(room)?.seat ?? 'p1') === myPlayerId) clearHostExpiry(roomId)
  await accept(room, myPlayerId, 'roomRejoined')
  publishRoomMembers(room)
  if (restoredDissolveVote) publishDissolveVote(room)
}

async function rejoinWithTicket ({ connection, reply }, { room, roomId, claims, ticketStatus }, dependencies, accept) {
  const { ticketMatchesRoom, ensureTicketBindings, seatHasAnotherActiveConnection, gameTicketVerifier,
    createResumeToken, revokePreviousSeatTicket, rotateAcceptedActionIdentity, clearEmptyRoomExpiry,
    restoreOfflineDissolveVote, publishRoomMembers, publishDissolveVote, publishState, publishGameStartPending } = dependencies
  const myPlayerId = claims.seat
  const waitingForClaimedStart = Boolean(room && !room.state && room.pendingGameStartEvent)
  if (!room || (!room.state && !waitingForClaimedStart) || !room.ticketBound || !ticketMatchesRoom(room, claims)) return reply('error', { code: 'RECOVERY_NOT_AVAILABLE', message: '恢复票据对应的进行中牌局不存在' })
  ensureTicketBindings(room)
  if (room.userIdsBySeat[myPlayerId] !== claims.sub) return reply('error', { code: 'RECOVERY_BINDING_MISMATCH', message: '恢复票据与原用户席位不匹配' })
  if (room.ticketJtisBySeat[myPlayerId] === claims.jti || ticketStatus.consumed) return reply('error', { code: 'RECOVERY_TICKET_USED', message: '恢复票据已使用' })
  if (seatHasAnotherActiveConnection(room, myPlayerId, connection)) return reply('error', { code: 'SEAT_ALREADY_CONNECTED', message: '该席位已被另一个活动连接占用' })
  try { gameTicketVerifier.consume(claims) } catch (error) { return reply('error', { code: 'RECOVERY_TICKET_USED', message: error instanceof Error ? error.message : '恢复票据已使用' }) }
  const previousResumeToken = room.resumeTokens[myPlayerId]
  const nextResumeToken = createResumeToken()
  revokePreviousSeatTicket(room, myPlayerId, claims.jti)
  if (previousResumeToken) rotateAcceptedActionIdentity(previousResumeToken, nextResumeToken, room)
  room.ticketJtisBySeat[myPlayerId] = claims.jti
  room.ticketExpiresAtBySeat[myPlayerId] = claims.exp
  room.resumeTokens[myPlayerId] = nextResumeToken
  room.seats[myPlayerId] = connection.id
  connection.roomId = roomId
  clearEmptyRoomExpiry(roomId)
  const restoredDissolveVote = restoreOfflineDissolveVote(room, myPlayerId)
  room.version += 1
  await accept(room, myPlayerId, 'roomRejoined')
  publishRoomMembers(room)
  if (restoredDissolveVote) publishDissolveVote(room)
  if (room.state) publishState(room)
  else publishGameStartPending(room)
}

async function joinRoom (context, entry, dependencies, accept) {
  const { reply, connection } = context
  const { roomId, claims, ticketStatus, existingSeat } = entry
  let { room } = entry
  const { rooms, ids, ticketMatchesRoom, createRoomRecord, ensureTicketBindings, seatIsOccupied,
    seatHasAnotherActiveConnection, revokePreviousSeatTicket, deleteAcceptedActionIdentity,
    gameTicketVerifier, clearHostExpiry, createResumeToken, ensureLobbyMetadata, clearEmptyRoomExpiry,
    autoStartMatchedRoom, publishRoomMembers, broadcastRooms } = dependencies
  if (existingSeat && (!claims || claims.seat !== existingSeat || !room.ticketBound || !ticketMatchesRoom(room, claims) || room.userIdsBySeat?.[existingSeat] !== claims.sub)) {
    return reply('error', { code: 'ALREADY_IN_ROOM', message: '当前连接已经在该房间中' })
  }
  if (claims?.purpose === 'rejoin') return rejoinWithTicket(context, entry, dependencies, accept)
  if (claims?.seat === 'p1') return reply('error', { message: 'p1 席位必须使用 createRoom 入桌' })
  if (ticketStatus.consumed || (claims && room?.ticketJtisBySeat?.[claims.seat] === claims.jti)) return reply('error', { code: 'GAME_TICKET_USED', message: '入桌票据已使用；请使用恢复票据或本地重连凭证' })
  let createdRoom = false
  if (!room && claims) { room = createRoomRecord({ roomId, ticketClaims: claims, roomSettings: claims.roomSettings }); rooms.set(roomId, room); createdRoom = true }
  if (!room) return reply('error', { message: '房间不存在' })
  if (!ticketMatchesRoom(room, claims)) return reply('error', { message: room.ticketBound ? '该房间要求有效匹配票据' : '入桌票据与房间不匹配' })
  ensureTicketBindings(room)
  if (room.state) return reply('error', { message: '对局已经开始，请使用重连凭证恢复席位' })
  const friend = room.entryKind === 'friend' && (!claims || claims.roomKind === 'friend')
  if (friend && room.pendingGameStartEvent) return reply('error', { message: '平台正在确认开局' })
  const known = friend && claims && room.friendMembers?.find(m => m.userId === claims.sub)
  const myPlayerId = friend
    ? known?.seat || friendAdmissionSeat(room, claims?.seat)
    : claims?.seat || ids.slice(1).find(id => !seatIsOccupied(room, id))
  if (!myPlayerId) return reply('error', { message: '房间已满' })
  const replacing = friend && room.botPlayerIds?.includes(myPlayerId)
  if (!friend && room.botPlayerIds?.includes(myPlayerId)) return reply('error', { message: '该席位已有机器人，请房主先移除后再加入' })
  if (seatHasAnotherActiveConnection(room, myPlayerId, connection)) return reply('error', { message: '匹配票据指定席位已被占用' })
  if (!replacing && claims && room.userIdsBySeat[myPlayerId] && room.userIdsBySeat[myPlayerId] !== claims.sub) {
    const previousTicketExpired = Number(room.ticketExpiresAtBySeat?.[myPlayerId]) * 1000 <= Date.now()
    if (room.entryKind !== 'friend' || !previousTicketExpired || room.seats[myPlayerId]) return reply('error', { message: '匹配席位已绑定其他用户' })
    revokePreviousSeatTicket(room, myPlayerId)
    deleteAcceptedActionIdentity(room.resumeTokens[myPlayerId])
    room.resumeTokens[myPlayerId] = null
    room.userIdsBySeat[myPlayerId] = null
    room.ticketJtisBySeat[myPlayerId] = null
    room.ticketExpiresAtBySeat[myPlayerId] = null
  }
  try { gameTicketVerifier.consume(claims) } catch (error) {
    if (createdRoom) { clearHostExpiry(roomId); rooms.delete(roomId) }
    return reply('error', { message: error instanceof Error ? error.message : '入桌票据已使用' })
  }
  if (replacing) vacateBot(room, myPlayerId)
  room.seats[myPlayerId] = connection.id
  room.resumeTokens[myPlayerId] ||= createResumeToken()
  ensureLobbyMetadata(room)
  if (!existingSeat) room.lobbyReady[myPlayerId] = false
  room.version += 1
  connection.roomId = roomId
  clearEmptyRoomExpiry(roomId)
  bindTicket(room, myPlayerId, claims, dependencies)
  autoStartMatchedRoom(room)
  if (friend && claims && !known) registerRoomMember(room, myPlayerId).entrySeat = claims.seat
  await accept(room, myPlayerId, 'roomJoined')
  publishRoomMembers(room)
  broadcastRooms()
}

// A replay never reserves or consumes a second ticket. Keep the reservation
// through the awaited commit, including a failed or early-returning handler.
export const createEntryCommandHandler = dependencies => async context => {
  const { acceptedActions, reserveAccepted = () => true, releaseAccepted = () => {} } = dependencies
  const { type, reply } = context
  const entry = inspectRoomEntry(context, dependencies)
  if (entry.error) return reply('error', entry.error)
  const { entryCacheKey, roomId, replaySeat } = entry
  if (replaySeat && await replayEntryResponse(context, entry, dependencies)) return

  for (const [key, previous] of acceptedActions) {
    if (key !== entryCacheKey && previous.pendingDurability && previous.response?.roomId === roomId) {
      return reply('error', { code: 'PERSISTENCE_PENDING', message: '上一请求仍在等待安全落盘，请先重试原 requestId' })
    }
  }
  if (entryCacheKey && !reserveAccepted(entryCacheKey)) {
    return reply('error', { code: 'IDEMPOTENCY_CAPACITY_REACHED', message: '安全落盘队列已满，请稍后重试', retryAfterMs: 500 })
  }
  const accept = (room, playerId, messageType) =>
    acceptEntryResponse(context, entryCacheKey, dependencies, room, playerId, messageType)
  try {
    if (type === 'createRoom') return await enterAsHost(context, entry, dependencies, accept)
    if (type === 'rejoinRoom') return await rejoinWithToken(context, entry, dependencies, accept)
    return await joinRoom(context, entry, dependencies, accept)
  } finally {
    releaseAccepted(entryCacheKey)
  }
}
