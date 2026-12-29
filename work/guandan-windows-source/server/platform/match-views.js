import { conflict, forbidden } from './errors.js'
import { friendRoomKind } from './friend-room-service.js'

const activeStatuses = new Set(['matching', 'matched', 'playing'])

// Recovery only locates the caller's current match. Credentials stay in the
// authenticated status response and are never included in this lookup.
export function activeMatchView (match, userId) {
  if (!match || !activeStatuses.has(match.status)) return null
  const participant = match.participants.find(item => item.userId === userId)
  if (!participant || !activeStatuses.has(participant.status)) return null
  return {
    ticketId: match.id,
    status: participant.status,
    ...(match.kind === friendRoomKind ? { roomKind: 'friend' } : { roomKind: 'match', queueId: match.mode }),
  }
}

export function matchView (match, userId, botFill) {
  const participant = match.participants.find(item => item.userId === userId)
  if (!participant) throw forbidden('该匹配记录不属于当前用户')
  const stableEntryAttemptId = typeof participant.entryAttemptId === 'string' && /^[A-Za-z0-9_-]{22,128}$/.test(participant.entryAttemptId)
    ? participant.entryAttemptId
    : null
  if (!stableEntryAttemptId) throw conflict('MATCH_ENTRY_IDENTITY_MISSING', '匹配入桌身份尚未完成迁移，请稍后重试')
  const ticketEntryAttemptId = participant.status === 'matched' && participant.gameTicket
    ? (participant.claims?.entryAttemptId || stableEntryAttemptId)
    : stableEntryAttemptId
  const base = {
    ticketId: match.id,
    matchId: match.id,
    queueId: match.mode,
    mode: match.mode,
    status: participant.status,
    joinedAt: participant.joinedAt,
    entryAttemptId: ticketEntryAttemptId,
    humanPlayerCount: match.participants.filter(item => !item.isBot && ['matching', 'matched', 'playing'].includes(item.status)).length,
    botCount: match.participants.filter(item => item.isBot && ['matched', 'playing'].includes(item.status)).length,
    ...(match.status === 'matching' && botFill.enabledFor(match) ? { botFillAt: botFill.deadlineFor(match) } : {}),
    ...(match.tournamentId ? { tournamentId: match.tournamentId, assignmentId: match.assignmentId, roundNumber: match.roundNumber, tableNumber: match.tableNumber } : {}),
  }
  if (participant.status !== 'matched') return base
  return { ...base, roomId: match.roomId, seat: participant.seat, gameEndpoint: participant.gameEndpoint, gameTicket: participant.gameTicket, joinToken: participant.gameTicket, expiresAt: participant.expiresAt }
}
