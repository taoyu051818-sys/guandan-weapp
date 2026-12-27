import { canonicalJsonFingerprint as fingerprint, matchesJsonFingerprint } from './canonical-json.js'
import { conflict, forbidden } from './errors.js'
import { friendRoomKind } from './friend-room-service.js'
import { normalizeSpectatorEvent, validateSpectatorEventMatchTime } from './spectator-domain.js'
import { blockTournamentAssignment } from './tournament-orchestrator.js'
import { isFixedTournament, tournamentRunError } from './tournament-service.js'
import { ensureCollections } from './state-collections.js'
import { applyFriendRoomRoster } from './friend-room-roster.js'
import { prepareLifecycle } from './spectator-lifecycle.js'

const identity = ({ eventId, matchId, sequence }) => ({ eventId, matchId, sequence })
const startClaim = (event, match) => event.type === 'game-start' && match ? {
  lifecycleClaim: { accepted: true, status: match.status, startedAt: Number(match.startedAt || event.at) },
} : {}

function receiptDecision (previous, event, fixedTimeout) {
  if (!previous) return 'new'
  if (matchesJsonFingerprint(previous.fingerprint, event)) return 'replay'
  if (fixedTimeout) return 'retained'
  throw conflict('SPECTATOR_EVENT_ID_CONFLICT', '同一个观战事件ID不能对应不同内容')
}

// A fixed assignment survives expiry of the waiting room. Do not reserve a
// sequence or overwrite a receipt when the replacement room starts at 1.
const retainedAssignment = (event, now, duplicate) => ({
  ...identity(event), accepted: true, duplicate, ignored: true, assignmentRetained: true, processedAt: now,
})

function rememberEvent (state, event, processedAt, { ignored, seatRelease, match } = {}) {
  state.spectatorEventReceipts[event.eventId] = {
    ...identity(event), fingerprint: fingerprint(event), processedAt,
    ...(ignored ? { ignored: true } : {}),
    ...(seatRelease ? { seatRelease: structuredClone(seatRelease) } : {}),
  }
  return {
    ...identity(event), accepted: true, duplicate: false,
    ...(ignored ? { ignored: true } : {}), processedAt,
    ...(seatRelease ? { seatRelease } : {}), ...startClaim(event, match),
  }
}

function alreadyClosed (match, feed, event) {
  if (event.type !== 'room-closed') return false
  const expired = event.reason === 'entry-timeout' && match.status === 'cancelled' &&
    match.cancelReason === 'entry-expired' && feed.abortedAt && feed.abortReason === 'entry-timeout'
  const friendTerminal = match.kind === friendRoomKind && ['cancelled', 'aborted', 'completed'].includes(match.status) &&
    (feed.abortedAt || feed.finishedAt)
  return expired || friendTerminal
}

function validateAppend (feed, event) {
  // 结算回调和公开事件使用两条独立异步通道。结算可能先到，因此允许牌局实际
  // 结束时间附近、序号连续的尾部公开动作补写；但正常完成后不能改判为 aborted。
  if (feed.finishedAt && event.at > feed.finishedAt + 60_000) throw conflict('SPECTATOR_FEED_FINISHED', '已结算牌桌不能写入该观战事件')
  const expectedSequence = (feed.events.at(-1)?.sequence || 0) + 1
  if (event.sequence !== expectedSequence) throw conflict('SPECTATOR_EVENT_OUT_OF_ORDER', '观战事件序号不连续', { expectedSequence, receivedSequence: event.sequence })
  if (feed.finishedAt && Number.isSafeInteger(feed.finalSpectatorSequence)) {
    if (event.sequence > feed.finalSpectatorSequence) {
      throw conflict('SPECTATOR_EVENT_AFTER_FINAL', '观战事件超过结算声明的最终序号', {
        finalSpectatorSequence: feed.finalSpectatorSequence,
        receivedSequence: event.sequence,
      })
    }
    if (event.sequence === feed.finalSpectatorSequence && (event.type !== 'round-end' || event.isGameWon !== true)) {
      throw conflict('INVALID_FINAL_SPECTATOR_EVENT', '结算声明的最终观战事件必须是获胜局 round-end')
    }
  }
  if (feed.events.length >= 100_000) throw conflict('SPECTATOR_FEED_LIMIT', '单桌观战事件数量已达上限')
}

function blockClosedAssignment (state, match, event) {
  const tournament = match.tournamentId ? state.tournaments[match.tournamentId] : null
  if (tournament && isFixedTournament(tournament) && match.assignmentId) {
    try {
      state.tournamentRuns[tournament.id] = blockTournamentAssignment(
        state.tournamentRuns[tournament.id],
        match.assignmentId,
        match.id,
        `牌桌异常终止：${event.reason}`,
        event.at,
      )
    } catch (error) {
      tournamentRunError(error)
    }
  }
}

function applyTransition (state, feed, event, { match, releasedUsers, feed: changes }) {
  state.matches[event.matchId] = match
  if (changes) Object.assign(feed, changes)
  for (const userId of releasedUsers) {
    if (state.activeMatchByUser[userId] === match.id) delete state.activeMatchByUser[userId]
  }
  if (event.type === 'room-closed') blockClosedAssignment(state, match, event)
}

/** Owns signed event ingestion and its single atomic transaction, never HTTP/WS transport. */
export class SpectatorEventService {
  constructor ({ store, now, markMatchPlaying, cancelExpiredFriendRoom, cancelExpiredUnstartedMatch, activeFriendTickets }) {
    Object.assign(this, { store, now, markMatchPlaying, cancelExpiredFriendRoom, cancelExpiredUnstartedMatch, activeFriendTickets })
  }

  replayReceipt (state, event, match, previous) {
    if (event.type === 'game-start' && match) {
      this.markMatchPlaying(state, match, event.at)
      const feed = state.spectatorFeeds[event.matchId]
      if (feed) feed.gameStartedAt ||= event.at
    }
    return {
      ...identity(event), accepted: true, duplicate: true,
      ignored: Boolean(previous.ignored), processedAt: previous.processedAt,
      ...(previous.seatRelease ? { seatRelease: structuredClone(previous.seatRelease) } : {}),
      ...startClaim(event, match),
    }
  }

  appendEvent (state, match, feed, event, now) {
    if (alreadyClosed(match, feed, event)) return rememberEvent(state, event, now, { ignored: true })
    const transition = prepareLifecycle(match, event)
    if (feed.abortedAt) throw conflict('SPECTATOR_FEED_ABORTED', '已终止牌桌不能继续写入观战事件')
    if (feed.finishedAt && event.type === 'room-closed') return rememberEvent(state, event, now, { ignored: true })
    validateAppend(feed, event)
    const { friendRoster, ...publicEvent } = event
    feed.events.push(structuredClone(publicEvent))
    if (event.type === 'game-start') {
      applyFriendRoomRoster(match, friendRoster)
      this.markMatchPlaying(state, match, event.at)
      feed.gameStartedAt ||= event.at
    }
    const seatRelease = transition?.seatRelease
      ? { ...transition.seatRelease, revokedTickets: this.activeFriendTickets(transition.departingPlayer, now) }
      : null
    if (transition) applyTransition(state, feed, event, transition)

    const settledResultId = state.gameResultByMatch?.[event.matchId]
    const replay = settledResultId ? state.replays[`rpl_${settledResultId}`] : null
    if (replay) replay.events = feed.events.map(item => structuredClone(item))
    return rememberEvent(state, event, now, { match, seatRelease })
  }

  async accept (eventId, rawEvent) {
    const now = this.now()
    const event = normalizeSpectatorEvent(eventId, rawEvent, now)
    const accepted = await this.store.transaction(state => {
      ensureCollections(state)
      const match = state.matches[event.matchId]
      const previous = state.spectatorEventReceipts[eventId]
      const fixedTimeout = event.type === 'room-closed' && event.reason === 'entry-timeout' &&
        match?.tournamentId && match?.assignmentId
      const decision = receiptDecision(previous, event, fixedTimeout)
      if (decision === 'replay') return this.replayReceipt(state, event, match, previous)
      if (decision === 'retained') return retainedAssignment(event, now, true)
      if (!match || match.roomId !== event.roomId) throw forbidden('观战事件与已分配匹配不一致')
      validateSpectatorEventMatchTime(event, match)
      if (event.type === 'game-start' && (
        this.cancelExpiredFriendRoom(state, match, now) ||
        this.cancelExpiredUnstartedMatch(state, match, now)
      )) {
        return { lifecycleExpired: true, matchId: match.id, expiredAt: now }
      }
      const feed = state.spectatorFeeds[event.matchId]
      if (!feed) throw conflict('SPECTATOR_FEED_NOT_READY', '观战事件流尚未建立')
      if (fixedTimeout) return retainedAssignment(event, now, false)
      return this.appendEvent(state, match, feed, event, now)
    })
    // The expiry cancellation must commit even though the claim is rejected.
    if (accepted.lifecycleExpired) {
      throw conflict('MATCH_ENTRY_EXPIRED', '牌桌入桌时限已过，平台已取消整桌；牌局服不得开始发牌', {
        matchId: accepted.matchId,
        expiredAt: accepted.expiredAt,
      })
    }
    return accepted
  }
}
