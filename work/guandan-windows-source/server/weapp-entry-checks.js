import { createHash } from 'node:crypto'
import { normalizeFriendRoomSettings } from './friend-room-settings.js'

const reject = error => ({ error })

// Local recovery uses its own credential. Ticket checks precede any lookup
// of an accepted response so a revoked credential cannot replay a receipt.
export function inspectRoomEntry ({ type, payload, connection, requestId }, dependencies) {
  const { ids, rooms, acceptedActions, maxRooms, entryConflictFor, inspectEntryTicket,
    ticketBlockedByClosedRoom, normalizeEntryAttemptId, pendingSeatReleaseFor, playerIn } = dependencies
  const host = type === 'createRoom'
  const credentialCacheKey = (kind, credential) => {
    if (!Number.isSafeInteger(requestId) || typeof credential !== 'string' || !credential) return null
    const digest = createHash('sha256').update(credential).digest('hex')
    return `${kind}:${digest}:${requestId}`
  }
  const roomId = String(payload.roomId || '')
  if (type !== 'rejoinRoom' && !/^\d{6}$/.test(roomId)) return reject({ message: '房间号无效' })
  const conflictingRoom = entryConflictFor(connection, roomId)
  if (conflictingRoom) return reject({ code: 'ALREADY_IN_ROOM', message: `请先离开房间 ${conflictingRoom.roomId}` })
  if (type === 'rejoinRoom') {
    const room = rooms.get(roomId)
    const myPlayerId = payload.myPlayerId
    if (!room || !ids.includes(myPlayerId)) return reject({ message: '房间或席位无效' })
    const entryCacheKey = credentialCacheKey('rejoin-token', payload.resumeToken)
    return { roomId, room, entryCacheKey, replaySeat: acceptedActions.get(entryCacheKey)?.response?.myPlayerId || myPlayerId }
  }
  if (!rooms.has(roomId) && rooms.size >= maxRooms) return reject({ code: 'ROOM_CAPACITY_REACHED', message: '房间服务已达到容量上限' })
  let ticketStatus
  try { ticketStatus = inspectEntryTicket(payload, host ? { roomId, seat: 'p1' } : { roomId }) } catch (error) {
    return reject({ message: error instanceof Error ? error.message : '入桌票据无效' })
  }
  const claims = ticketStatus.claims
  if (!host && claims?.seat === 'observer') return reject({ message: '牌桌尚未准备，请稍后重试' })
  if (ticketBlockedByClosedRoom(claims)) return reject({ code: 'ROOM_CLOSED', message: '该平台房间已经关闭' })
  if (host && claims?.purpose === 'rejoin') return reject({ code: 'RECOVERY_TICKET_REQUIRES_JOIN', message: '恢复票据必须使用 joinRoom' })
  const entryAttemptId = normalizeEntryAttemptId(payload.entryAttemptId)
  if (entryAttemptId === undefined) return reject({ code: 'INVALID_ENTRY_ATTEMPT_ID', message: 'entryAttemptId 必须是22至128位URL安全随机字符串' })
  if (claims && entryAttemptId !== claims.entryAttemptId) return reject({ code: 'ENTRY_ATTEMPT_MISMATCH', message: 'entryAttemptId 与签名入桌票据不匹配' })
  let requestedRoomSettings
  if (host) {
    try { requestedRoomSettings = normalizeFriendRoomSettings(claims?.roomSettings ?? payload.roomSettings, { strict: true }) } catch (error) {
      return reject({ message: error instanceof Error ? error.message : '好友房设置无效' })
    }
  }
  const room = rooms.get(roomId)
  if (!host && claims?.roomKind === 'friend' && room?.revokedFriendUserIds?.includes(claims.sub)) return reject({ code: 'FRIEND_ROOM_PARTICIPANT_REVOKED', message: '该用户已被房主移出此好友房' })
  if (claims && room?.revokedTicketJtis?.some(item => item.jti === claims.jti)) {
    return host
      ? reject({ code: 'ROOM_TICKET_REVOKED', message: '该入桌票据已被撤销' })
      : reject({ code: 'FRIEND_ROOM_TICKET_REVOKED', message: '该好友房入桌票据已被撤销' })
  }
  if (pendingSeatReleaseFor(room, claims)) return reject({ code: 'FRIEND_SEAT_RELEASE_PENDING', message: '该席位正在等待平台确认离席' })
  const existingSeat = !host && room && playerIn(room, connection.id)
  const entryCacheKey = claims
    ? credentialCacheKey('entry-ticket', claims.jti)
    : credentialCacheKey(entryAttemptId ? 'entry-attempt' : 'entry-connection', entryAttemptId || connection.id)
  const replaySeat = acceptedActions.get(entryCacheKey)?.response?.myPlayerId || (host ? 'p1' : claims?.seat)
  return { roomId, room, entryCacheKey, replaySeat, existingSeat, ticketStatus, claims, requestedRoomSettings }
}
