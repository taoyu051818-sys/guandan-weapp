import { DuplicateStartClaims } from './duplicate-start-claims.js'
import { prepareDuplicateAutomaticPlay } from './duplicate-auto-policy.js'
import { JsonRoomStateStore } from './room-state-store.js'
import { duplicateEntry } from './duplicate-room-admission.js'
import { duplicateAction, duplicateEvent, duplicateEndEvent, canStartDuplicate } from './duplicate-room-actions.js'
import { duplicateSnapshot, captureDuplicateObservers } from './duplicate-room-projection.js'
import { DUPLICATE_SEATS, occupant, globalSeat, tableOf, localSeat, dealDuplicateRound, playDuplicate } from './duplicate-room-model.js'
const ENTRY = new Set(['createRoom', 'joinRoom', 'rejoinRoom'])

/** Single owner for eight-seat admission and two independent tables, isolated from normal rooms. */
export class DuplicateRoomRuntime {
  constructor ({ botJobs, connections, send, verifier, reporter, filePath, random, maxRooms = 64, now = Date.now }) {
    Object.assign(this, { botJobs, connections, send, verifier, reporter, random, now, maxRooms })
    this.store = new JsonRoomStateStore({ filePath }); this.rooms = new Map(this.store.load().rooms.map(r => [r.roomId, r]))
    this.queue = Promise.resolve(); this.delivering = new Set(); this.disposed = false
    for (const r of this.rooms.values()) r.members.forEach(m => { m.connectionId = null; m.swap = null })
    this.starts = new DuplicateStartClaims(this)
    this.timer = setInterval(() => {
      if (this.tickPending || this.disposed) return
      this.tickPending = true
      void this.serial(() => this.tick()).catch(e => console.warn('Duplicate tick:', e.message))
        .finally(() => { this.tickPending = false })
    }, 100)
    this.timer.unref?.()
  }
  serial (fn) { const task = this.queue.then(fn); this.queue = task.catch(() => {}); return task }
  owns (connection, message) {
    if (connection.duplicateRoomId || this.rooms.has(String(message?.payload?.roomId))) return true
    if (ENTRY.has(message?.type) && message.payload?.roomSettings?.format === 'duplicate') return true
    if (!ENTRY.has(message?.type) || !message?.payload?.gameTicket) return false
    try { return this.verifier.inspectWithConsumptionStatus(message.payload.gameTicket).claims?.roomSettings?.format === 'duplicate' } catch { return false }
  }
  async commit (draft) {
    const rooms = new Map(this.rooms); rooms.set(draft.roomId, draft)
    const stored = [...rooms.values()].map(r => ({ ...r, members: r.members.map(m => ({ ...m, connectionId: null })) }))
    await this.store.save({ rooms: stored, acceptedActions: [] })
    this.rooms.set(draft.roomId, structuredClone(draft))
  }
  async handle (connection, message) {
    const pending = await this.dispatch(connection, message)
    await pending?.completion
  }
  dispatch (connection, message) {
    return this.serial(async () => {
      const { type, requestId } = message
      const p = message.payload || {}
      const reply = (t, body) => this.send(connection, t, { requestId, ...body })
      try {
        if (!Number.isSafeInteger(requestId) || requestId < 1) throw new Error('请求编号无效')
        const roomId = String(p.roomId || connection.duplicateRoomId || '')
        if (connection.roomId && connection.roomId !== roomId) throw new Error('请先离开当前牌局')
        const original = this.rooms.get(roomId)
        let room = original && structuredClone(original)
        let member, recovery
        if (ENTRY.has(type)) {
          if (!room && [...this.rooms.values()].filter(r => !['closed', 'ended'].includes(r.phase)).length >= this.maxRooms) throw new Error('复式房间已满，请稍后重试')
          ;({ room, member, recovery } = duplicateEntry(room, connection, message, this.verifier, this.now()))
          room.version++; await this.commit(room)
          connection.duplicateRoomId = roomId; connection.roomId = roomId
          reply(recovery || type === 'rejoinRoom' ? 'roomRejoined' : type === 'createRoom' ? 'roomCreated' : 'roomJoined', {
            ...duplicateSnapshot(room, member, this.now()), resumeToken: member.token })
          this.publish(room); return
        }
        member = room?.members.find(m => m.connectionId === connection.id && !m.left)
        if (!member || connection.duplicateRoomId !== roomId) throw new Error('未授权的复式操作')
        if (type === 'ping') { reply('pong', {}); return }
        const fingerprint = JSON.stringify([type, p])
        const receipt = member.receipts?.[requestId]
        if (receipt) {
          if (receipt.fingerprint !== fingerprint) throw new Error('相同请求编号不能提交不同动作')
          reply(receipt.type, receipt.body); this.publish(room); return
        }
        let responseType = 'actionAccepted'
        if (type === 'startGame') {
          if (room.phase !== 'lobby' || member.userId !== room.hostUserId || !canStartDuplicate(room)) throw new Error('需八席到齐并全部准备，由房主开始')
          if (room.pendingStart) throw new Error('平台确认开局中，请稍后重试')
          room.pendingStartRequest = { requestId, fingerprint }
          room.pendingStart = duplicateEvent(room, { type: 'game-start', roundSequence: 1,
            friendRoster: Object.fromEntries(DUPLICATE_SEATS.map(s => [s, occupant(room, s).userId])) }, this.now())
          await this.commit(room)
          this.publish(room)
          return { completion: this.starts.schedule(room, (t, payload) => {
            if (connection.duplicateRoomId === roomId && this.connections.get(connection.id) === connection) reply(t, payload)
          }) }
        } else responseType = duplicateAction(room, member, type, p, { now: this.now(), random: this.random }) || responseType
        if (room.phase === 'playing' && room.roundTallied && canStartDuplicate(room)) dealDuplicateRound(room, this.random, this.now())
        room.version++; duplicateEndEvent(room, this.now()); captureDuplicateObservers(room, this.now())
        const body = this.recordReceipt(room, member, { requestId, fingerprint }, type, responseType)
        await this.commit(room)
        reply(responseType, body)
        if (responseType === 'roomLeft') { connection.roomId = null; connection.duplicateRoomId = null }
        this.publish(room); this.flush(room)
      } catch (error) { reply('error', { message: error.message || '复式操作失败' }) }
    })
  }
  recordReceipt (room, member, { requestId, fingerprint }, requestType, type) {
    const body = { roomId: room.roomId, version: room.version, gameVersion: duplicateSnapshot(room, member, this.now()).gameVersion, requestType }
    member.receipts ||= {}; member.receipts[requestId] = { fingerprint, type, body }
    const keys = Object.keys(member.receipts); if (keys.length > 256) delete member.receipts[keys[0]]
    return body
  }
  async finishStart (room, rejection, reply) {
    const now = this.now()
    const { pendingStart: event, pendingStartRequest: request } = room
    room.pendingStart = null
    delete room.pendingStartRequest
    if (rejection) {
      // A rejected start consumed no platform sequence. Close at exactly
      // that position so delivery cannot leave a permanent sequence gap.
      room.phase = 'closed'; room.closeReason = 'start-rejected'; room.endedAt = now
      room.sequence = event.sequence - 1
      room.events.push(duplicateEvent(room, { type: 'room-closed', reason: room.closeReason }, now))
    } else {
      room.startedAt = event.at
      room.totalDeadlineAt = room.settings.totalTimeMinutes ? room.startedAt + room.settings.totalTimeMinutes * 60000 : null
      dealDuplicateRound(room, this.random, now)
    }
    room.version++
    captureDuplicateObservers(room, now)
    const host = room.members.find(m => m.userId === room.hostUserId)
    const body = !rejection && request && this.recordReceipt(room, host, request, 'startGame', 'actionAccepted')
    await this.commit(room)
    if (rejection) reply?.('error', { message: rejection.message || '平台拒绝开局' })
    else if (body) reply?.('actionAccepted', body)
    this.publish(room); this.flush(room)
  }
  publish (room) {
    for (const m of room.members) {
      const connection = this.connections.get(m.connectionId)
      if (!connection || m.left) continue
      if (room.phase === 'closed') {
        if (connection.roomId !== room.roomId || connection.duplicateRoomId !== room.roomId) continue
        connection.roomId = null; connection.duplicateRoomId = null; connection.duplicateViewKey = null
        this.send(connection, 'roomDissolved', { roomId: room.roomId, reason: room.closeReason || 'host-left' })
      }
      else {
        const snapshot = duplicateSnapshot(room, m, this.now())
        const key = `${m.seat}/${m.watch}/${snapshot.state?.roundId}/${snapshot.roomRole}/${snapshot.phase}`
        this.send(connection, snapshot.state && connection.duplicateViewKey === key ? 'gameState' : 'roomView', snapshot)
        connection.duplicateViewKey = key
      }
    }
  }
  flush (room) {
    for (const event of room.events) {
      if (this.delivering.has(event.eventId) || this.reporter.isQuarantined?.(event)) continue
      this.delivering.add(event.eventId)
      void this.reporter.enqueue(event).then(accepted => this.serial(async () => {
        const current = structuredClone(this.rooms.get(room.roomId))
        if (!current) return
        if (event.type === 'seat-left') {
          const revoked = accepted?.seatRelease?.revokedTickets || []
          for (const ticket of revoked) if (typeof ticket.jti === 'string' && !current.usedTickets.includes(ticket.jti)) current.usedTickets.push(ticket.jti)
        }
        current.events = current.events.filter(e => e.eventId !== event.eventId)
        await this.commit(current)
      })).catch(e => console.warn('Duplicate event pending:', e.message)).finally(() => this.delivering.delete(event.eventId))
    }
  }
  disconnected (connection) {
    return this.serial(async () => {
      const original = this.rooms.get(connection.duplicateRoomId)
      if (!original) return
      // Transport disconnection is a fact, not a reversible game action. Keep it
      // offline even if storage is unavailable; later commits persist trustee state.
      let changed = false
      for (const m of original.members) if (m.connectionId === connection.id) {
        m.connectionId = null; m.trustee = true; changed = true; m.swap = null
        for (const other of original.members) if (other.swap?.to === m.userId) other.swap = null
      }
      if (!changed) return
      const room = structuredClone(original)
      room.version++; await this.commit(room); this.publish(room)
    })
  }
  async tick () {
    if (this.disposed) return
    for (const original of [...this.rooms.values()]) {
      this.flush(original)
      const room = structuredClone(original); const now = this.now(); let changed = false
      if (room.tables && room.settings.spectator !== 'live' && room.members.some(m => !m.seat && m.connectionId && !m.left)
        && now - (room.observerPublishedAt || 0) >= 1000) { room.observerPublishedAt = now; changed = true }
      if (room.pendingStart) {
        this.starts.schedule(room)
        continue
      }
      if (room.phase === 'lobby' && room.expiresAt <= now) {
        room.phase = 'closed'; room.closeReason = 'entry-timeout'; room.endedAt = now; changed = true
        room.events.push(duplicateEvent(room, { type: 'room-closed', reason: 'entry-timeout' }, now))
      }
      if (room.phase === 'playing' && room.totalDeadlineAt && now >= room.totalDeadlineAt) {
        room.phase = 'ended'; room.endReason = 'time-limit'; room.endedAt = now; changed = true
      }
      if (room.phase === 'playing') for (const name of ['A', 'B']) {
        const table = room.tables[name]
        if (table.state.phase === 'settled') continue
        const m = occupant(room, globalSeat(name, table.state.currentTurn))
        if (!(m.bot || m.trustee || !m.connectionId || now >= table.deadlineAt)) continue
        const previousPlan = table.pendingBotPlay
        const seed = Number(room.roomId) + (name === 'A' ? 1 : 2)
        if (this.botJobs?.deferDuplicate(this, room, name, seed)) continue
        const plan = prepareDuplicateAutomaticPlay(table, seed, this.now)
        if (previousPlan !== table.pendingBotPlay) changed = true
        if (plan.waitMs > 0) continue
        const move = plan.cards
        playDuplicate(room, m, move.length ? 'play' : 'pass', { cardIds: move?.map(c => c.id) }, now)
        changed = true
      }
      if (room.phase === 'playing' && room.roundTallied && canStartDuplicate(room)) { dealDuplicateRound(room, this.random, now); changed = true }
      if (changed) { room.version++; duplicateEndEvent(room, now); captureDuplicateObservers(room, now); await this.commit(room); this.publish(room); this.flush(room) }
      // Closed snapshots remain tombstones until all issued entry tickets and the room lease expire.
      if (['closed', 'ended'].includes(room.phase) && now > Math.max(room.expiresAt, room.endedAt || 0) + 86400000 && !room.events.length) {
        const remaining = new Map(this.rooms); remaining.delete(room.roomId)
        await this.store.save({ rooms: [...remaining.values()].map(r => ({ ...r, members: r.members.map(m => ({ ...m, connectionId: null })) })), acceptedActions: [] })
        this.rooms.delete(room.roomId)
      }
    }
  }
  async dispose () {
    this.disposed = true; clearInterval(this.timer); await this.queue
    for (const room of this.rooms.values()) this.reporter.stop?.(room.matchId)
    await this.store.whenIdle()
  }
}
