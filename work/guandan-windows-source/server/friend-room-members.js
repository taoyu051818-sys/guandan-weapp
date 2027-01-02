/** Friend-room identity is independent of a playing seat. Never use the view target for authorization. */
export const FRIEND_SEATS = ['p1', 'p2', 'p3', 'p4']
export const supportsRoomObservers = room => room?.entryKind === 'friend' && ['live', 'delay-15', 'delay-30', 'delay-60', 'delayed-round'].includes(room.roomSettings?.spectator)
export const roomMember = (room, connectionId) => connectionId && room?.friendMembers?.find(member => member.connectionId === connectionId) || null
export const friendHost = room => room.friendMembers?.find(member => member.userId === room.friendHostUserId)
export const memberIsHost = (room, connectionId) => {
  const member = roomMember(room, connectionId)
  return Boolean(connectionId && (member ? member.userId === room.friendHostUserId : room?.seats?.p1 === connectionId))
}
export const memberForToken = (room, token, sameToken) => room?.friendMembers?.find(member => sameToken(member.resumeToken, token)) || null

export const registerRoomMember = (room, seat, { name = '牌友', hostUserId } = {}) => {
  if (room?.entryKind !== 'friend' || !room.userIdsBySeat || !room.resumeTokens?.[seat]) return null
  room.friendMembers ||= []
  const userId = room.userIdsBySeat[seat] || `local:${room.resumeTokens[seat]}`
  let member = room.friendMembers.find(item => item.userId === userId || (!room.ticketBound && item.seat === seat))
  if (!member) {
    member = { userId, seat, entrySeat: seat, name, viewPlayerId: seat, resumeToken: room.resumeTokens[seat] }
    room.friendMembers.push(member)
  }
  Object.assign(member, { connectionId: room.seats[seat], resumeToken: room.resumeTokens[seat], jti: room.ticketJtisBySeat[seat], exp: room.ticketExpiresAtBySeat[seat] })
  room.friendHostUserId ||= hostUserId || (seat === 'p1' ? userId : null)
  return member
}

export const clearMemberSeat = (room, member) => {
  const seat = member.seat
  if (!seat) return
  for (const field of ['seats', 'resumeTokens', 'userIdsBySeat', 'ticketJtisBySeat', 'ticketExpiresAtBySeat']) room[field][seat] = null
  room.lobbyReady[seat] = false
  member.seat = null
}

export const moveRoomMember = (room, member, seat) => {
  if (room.entryKind !== 'friend' || (!supportsRoomObservers(room) && seat === null)) throw new Error('本房间未允许观战')
  if (room.state || room.pendingGameStartEvent) throw new Error('开局后不能站起或重新入座，请在下一场调整座位')
  if (seat !== null && !FRIEND_SEATS.includes(seat)) throw new Error('座位无效')
  if (seat === member.seat) return
  if (seat === 'p1' && room.ticketBound && !friendHost(room)) throw new Error('请等待房主入座')
  if (seat && (room.resumeTokens[seat] || room.botPlayerIds?.includes(seat))) throw new Error('该座位已有人，请选择空座位')
  clearMemberSeat(room, member)
  member.swap = null
  member.seat = seat
  if (seat) {
    room.seats[seat] = member.connectionId
    room.resumeTokens[seat] = member.resumeToken
    room.userIdsBySeat[seat] = member.userId.startsWith('local:') ? null : member.userId
    room.ticketJtisBySeat[seat] = member.jti || null
    room.ticketExpiresAtBySeat[seat] = member.exp || null
    room.lobbyReady[seat] = false
    member.viewPlayerId = seat
  }
  room.version += 1
}

// A ticket authorizes a member. The physical seat can change before the roster locks.
export const friendAdmissionSeat = (room, preferred) => {
  const available = id => !room.resumeTokens[id] && !room.seats[id] && !room.botPlayerIds?.includes(id)
  if (preferred && available(preferred)) return preferred
  const seats = friendHost(room) ? FRIEND_SEATS : FRIEND_SEATS.slice(1)
  return seats.find(available) || (room.botPlayerIds?.includes(preferred) ? preferred : seats.find(id => room.botPlayerIds?.includes(id)))
}

export const vacateBot = (room, id) => {
  if (!room.botPlayerIds?.includes(id)) return
  room.botPlayerIds = room.botPlayerIds.filter(other => other !== id)
  if (room.botUserIdsBySeat) delete room.botUserIdsBySeat[id]
  room.userIdsBySeat[id] = null
  room.lobbyReady[id] = false
}

const validRequest = (from, to) => Boolean(from?.seat && to?.seat && from.connectionId && to.connectionId &&
  from.swap?.to === to.userId && from.swap?.seat === to.seat && from.swap?.expires > Date.now())
const seatRequests = (room, member) => {
  if (room.state || room.pendingGameStartEvent || !member?.seat) return {}
  const people = room.friendMembers || []
  return { swapTarget: people.find(other => validRequest(member, other))?.seat || null,
    swapFrom: people.filter(other => validRequest(other, member)).map(other => other.seat),
    offlineSeats: people.filter(other => other.seat && !other.connectionId).map(other => other.seat) }
}

export const changeFriendSeat = (room, member, seat, mode) => {
  if (room.state || room.pendingGameStartEvent) throw new Error('开局后不能换座')
  if (!FRIEND_SEATS.includes(seat) || seat === member.seat) throw new Error('请选择其他座位')
  const source = member.seat
  const target = room.friendMembers.find(other => other.seat === seat)
  if (mode === 'cancel') { member.swap = null; room.version++; return }
  if (mode === 'request' || mode === 'accept') {
    if (!source || !target?.connectionId) throw new Error('对方不在线，请重新选择')
    if (mode === 'request') {
      member.swap = { to: target.userId, seat, expires: Date.now() + 60000 }
      room.version++
      return
    }
    if (!validRequest(target, member)) throw new Error('换座请求已失效')
    clearMemberSeat(room, target)
    moveRoomMember(room, member, seat)
    moveRoomMember(room, target, source)
  } else if (mode === 'bot') {
    if (!source || !room.botPlayerIds?.includes(seat)) throw new Error('机器人已离开该座位')
    const bot = room.botUserIdsBySeat?.[seat]
    vacateBot(room, seat)
    moveRoomMember(room, member, seat)
    room.botPlayerIds.push(source)
    room.botPlayerIds.sort()
    if (bot) room.userIdsBySeat[source] = room.botUserIdsBySeat[source] = bot
    room.lobbyReady[source] = true
  } else {
    moveRoomMember(room, member, seat)
  }
  for (const other of room.friendMembers) if (other.swap && [member.userId, target?.userId].includes(other.swap.to)) other.swap = null
}

export const friendMemberMetadata = (room, member) => ({
  ...seatRequests(room, member),
  roomRole: member?.seat ? 'player' : 'observer',
  seatedPlayerId: member?.seat || null,
  viewPlayerId: member?.seat || member?.viewPlayerId || 'p1',
  isRoomHost: Boolean(member && member.userId === room.friendHostUserId),
  hostPlayerId: friendHost(room)?.seat || null,
  observers: (room.friendMembers || []).filter(item => !item.seat).map(item => ({ name: item.name, isHost: item.userId === room.friendHostUserId })),
})
