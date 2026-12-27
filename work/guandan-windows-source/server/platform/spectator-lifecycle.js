import { conflict } from './errors.js'
import { friendRoomKind } from './friend-room-service.js'
import { validateFriendPersonalScores } from './friend-room-personal-scores.js'

const active = participant => ['matching', 'matched', 'playing'].includes(participant.status)

function findDepartingPlayer (match, event) {
  if (match.kind !== friendRoomKind) throw conflict('FRIEND_SEAT_EVENT_REQUIRED', '只有好友房可以释放固定席位')
  if (!['matching', 'matched'].includes(match.status) && !(match.status === 'playing' && event.playerId === 'observer')) throw conflict('FRIEND_SEAT_LOCKED', '好友房已经开始或结束，不能释放席位')
  const leavingParticipant = match.participants.find(participant => (
    (participant.seat === event.playerId || ((match.roomSettings?.spectator !== 'off' || match.roomSettings?.format === 'duplicate') && match.status !== 'playing')) &&
    participant.userId === event.userId
  ))
  const pendingCancellation = Boolean(
    leavingParticipant?.status === 'cancelled' &&
    leavingParticipant.cancellationRequestedAt &&
    !leavingParticipant.seatLifecycleConfirmedAt
  )
  if (!leavingParticipant || (!active(leavingParticipant) && !pendingCancellation)) {
    throw conflict('FRIEND_SEAT_BINDING_MISMATCH', '离席事件与平台席位绑定不一致')
  }
  return leavingParticipant
}

function validateFriendEnd (match, event) {
  if (match.kind !== friendRoomKind) throw conflict('FRIEND_MATCH_END_REQUIRED', '只有好友房可以使用配置终局事件')
  if (match.status !== 'playing') throw conflict('FRIEND_MATCH_NOT_PLAYING', '好友房不在可结束的 playing 状态')
  if (Number.isFinite(Number(match.startedAt)) && event.endedAt < Number(match.startedAt)) {
    throw conflict('FRIEND_MATCH_END_BEFORE_START', '好友房结束时间不能早于平台确认的开局时间')
  }
  const configuredRounds = Number(match.roomSettings?.rounds)
  const totalTimeMinutes = Number(match.roomSettings?.totalTimeMinutes)
  validateFriendPersonalScores(match.roomSettings, event)
  const scoreWinner = event.scores.teamA === event.scores.teamB
    ? null
    : (event.scores.teamA > event.scores.teamB ? 'teamA' : 'teamB')
  if (event.reason === 'round-limit') {
    if (!Number.isSafeInteger(configuredRounds) || event.roundsPlayed !== configuredRounds) {
      throw conflict('FRIEND_ROUND_LIMIT_MISMATCH', '好友房完成局数与签名房间配置不一致')
    }
    if (event.winnerTeam !== scoreWinner) throw conflict('FRIEND_MATCH_WINNER_MISMATCH', '好友房胜方必须由最终比分确定')
  } else {
    if (!(totalTimeMinutes > 0)) throw conflict('FRIEND_TIME_LIMIT_DISABLED', '好友房未配置总时限')
    if (event.roundsPlayed > configuredRounds) throw conflict('FRIEND_MATCH_ROUNDS_EXCEEDED', '好友房已完成局数超过签名配置')
    if (event.winnerTeam !== null) throw conflict('FRIEND_TIME_LIMIT_MUST_DRAW', '中局总时限终局必须按 draw 上报')
    const earliestTimeLimitEnd = Number(match.startedAt) + totalTimeMinutes * 60_000
    if (!Number.isSafeInteger(earliestTimeLimitEnd) || event.endedAt < earliestTimeLimitEnd) {
      throw conflict('FRIEND_TIME_LIMIT_EARLY', '好友房尚未达到签名配置的总时限')
    }
  }
  return {
    reason: event.reason,
    scores: structuredClone(event.scores),
    roundsPlayed: event.roundsPlayed,
    endedAt: event.endedAt,
    winnerTeam: event.winnerTeam,
    ...(event.playerScores ? { playerScores: structuredClone(event.playerScores) } : {}),
  }
}

// Compute the new participant and match without touching the input snapshot.
// The transaction owner applies the active-user and feed changes together.
function releaseSeat (original, event, participant) {
  const leavingParticipant = { ...participant }
  const match = { ...original, participants: original.participants.map(p => p === participant ? leavingParticipant : p) }
  const seatRelease = {
    playerId: event.playerId,
    userId: event.userId,
    revokedTicketJti: leavingParticipant.claims?.jti || null,
    revokedTicketExp: Number(leavingParticipant.claims?.exp) || null,
  }
  leavingParticipant.status = 'cancelled'
  leavingParticipant.cancelledAt = event.at
  leavingParticipant.leaveReason = event.reason
  leavingParticipant.ticketRevokedAt = event.at
  leavingParticipant.seatLifecycleConfirmedAt = event.at
  leavingParticipant.revokedTicketJti = leavingParticipant.claims?.jti || null
  leavingParticipant.revokedTicketExpiresAt = Number(leavingParticipant.expiresAt) || null
  delete leavingParticipant.gameTicket
  delete leavingParticipant.joinToken
  delete leavingParticipant.gameEndpoint
  delete leavingParticipant.expiresAt
  delete leavingParticipant.claims
  delete leavingParticipant.cancellationRequestedAt
  if (event.reason === 'kicked' && !match.bannedUserIds?.includes(event.userId)) {
    match.bannedUserIds = [...(match.bannedUserIds || []), event.userId]
  }
  if (active(participant) && match.status === 'matched') {
    match.status = 'matching'
    delete match.matchedAt
  }
  return { match, releasedUsers: [event.userId], seatRelease, departingPlayer: participant }
}

function finishMatch (original, event, friendMatchEnd) {
  const match = { ...original, friendMatchEnd }
  const feed = { matchEnd: structuredClone(friendMatchEnd), finalSpectatorSequence: event.sequence }
  const completed = event.reason === 'round-limit'
  if (completed) {
    feed.finishedAt = event.endedAt
    feed.abortedAt = null
    feed.abortReason = null
    match.status = 'completed'
    match.completedAt = event.endedAt
    match.completionReason = event.reason
  } else {
    feed.abortedAt = event.endedAt
    feed.abortReason = event.reason
    match.status = 'aborted'
    match.abortedAt = event.endedAt
    match.abortReason = event.reason
  }
  const releasedUsers = []
  match.participants = original.participants.map(participant => {
    if (!active(participant)) return participant
    releasedUsers.push(participant.userId)
    return completed
      ? { ...participant, status: 'completed', completedAt: event.endedAt }
      : { ...participant, status: 'aborted', abortedAt: event.endedAt }
  })
  return { match, feed, releasedUsers }
}

// An abnormal close terminates every seat, including previously cancelled seats.
function closeRoom (original, event) {
  const feed = { abortedAt: event.at, abortReason: event.reason, finalSpectatorSequence: event.sequence }
  const match = { ...original, status: 'aborted', abortedAt: event.at, abortReason: event.reason,
    participants: original.participants.map(p => ({ ...p, status: 'aborted', abortedAt: event.at })) }
  return { match, feed, releasedUsers: match.participants.map(p => p.userId) }
}

// Validate the event's domain before checking the sequence fence. Only look
// up live tickets after the event is eligible for append.
export function prepareLifecycle (match, event) {
  const waitingFriendRoomLifecycle = Boolean(
    match.kind === friendRoomKind &&
    match.status === 'matching' &&
    (event.type === 'seat-left' || event.type === 'room-closed' || (event.type === 'game-start' && event.friendRoster))
  )
  if (!waitingFriendRoomLifecycle && !['matched', 'playing', 'completed', 'aborted'].includes(match.status)) {
    throw conflict('MATCH_NOT_SPECTATABLE', '当前匹配不能写入观战事件')
  }
  switch (event.type) {
    case 'seat-left': return releaseSeat(match, event, findDepartingPlayer(match, event))
    case 'match-ended': return finishMatch(match, event, validateFriendEnd(match, event))
    case 'room-closed': return closeRoom(match, event)
    default: return null
  }
}
