import { Color, Node, Vec3 } from 'cc'
import type { PlayerId } from '../../core/generated'
import type { LobbyController, LobbySnapshot } from '../../network/LobbyController'
import type { ScreenAdapter } from '../../ui/ScreenAdapter'
import { RuntimeUiFactory } from '../../ui/RuntimeUiFactory'
import { describeFriendRoomRules } from './FriendRoomSettingsPolicy'
import { renderDuplicateWaiting } from './DuplicateRoomWaitingView'

/** Owns waiting-room seats, ready state, and server-projected room capabilities. */
export class FriendRoomWaitingPresenter {
  public constructor (
    private readonly screen: ScreenAdapter,
    private readonly lobby: LobbyController,
    private readonly defaultAvatar: string,
    private readonly leave: () => void,
  ) {}

  /** Connection feedback on the table; no intermediate lobby or manual token UI. */
  public renderEntering (ui: RuntimeUiFactory, status: string): void {
    this.compactButton(ui, '取消', this.screen.safeLeftX(60), this.screen.safeTopY(42), 82, this.leave)
    ui.outlinedLabel(status, 0, 0, 22, {
      width: Math.min(580, this.screen.safeSize().x * 0.7), height: 64,
      color: new Color(247, 232, 185), outlineColor: new Color(46, 55, 40), outlineWidth: 2,
    })
  }

  public render (ui: RuntimeUiFactory, snapshot: LobbySnapshot, signedPlatformEntry: boolean, invite?: () => void): void {
    if (snapshot.duplicate) return renderDuplicateWaiting(ui, this.screen, this.lobby, snapshot, this.leave, invite, this.defaultAvatar)
    const roomId = snapshot.roomId
    const myPlayerId = snapshot.myPlayerId
    if (!roomId || !myPlayerId) return
    const safeWidth = this.screen.safeSize().x
    const safeHeight = this.screen.safeSize().y
    const readyPlayers = new Set(snapshot.lobbyReadyPlayerIds ?? [])
    const bots = new Set(snapshot.botPlayerIds ?? [])
    const gameStartPending = Boolean(snapshot.gameStartPending)
    const matched = snapshot.entryKind === 'match'
    const canUseBots = !gameStartPending && !snapshot.observerWaiting && (snapshot.capabilities?.canUseBots ?? !signedPlatformEntry)
    const canKickMembers = !gameStartPending && !snapshot.observerWaiting && (snapshot.capabilities?.canKickMembers ?? true)
    const members = new Set(snapshot.members)
    const occupied = new Set<PlayerId>([...snapshot.members, ...(snapshot.botPlayerIds ?? [])])
    const host = snapshot.isRoomHost ?? myPlayerId === 'p1'
    const observer = snapshot.roomRole === 'observer'
    const canMove = !matched && !gameStartPending && !snapshot.observerWaiting && Boolean(snapshot.roomRole)
    const canWatch = canMove && snapshot.roomSettings?.spectator !== 'off'
    const cx = this.screen.safeLeftX(safeWidth / 2)
    const top = this.screen.safeTopY(0)
    const actionY = this.screen.safeBottomY(82)
    const compact = safeHeight < 505
    const green = new Color(41, 137, 103)
    const gold = new Color(198, 137, 36)
    if (!gameStartPending) this.compactButton(ui, '返回', this.screen.safeLeftX(60), top - 36, 82, this.leave)
    ui.outlinedLabel(matched ? '匹配中' : `好友房 ${roomId}`, cx, top - 32, 28, {
      width: Math.min(330, safeWidth * 0.38), height: 40,
      color: new Color(255, 232, 139), outlineColor: new Color(41, 48, 35), outlineWidth: 4,
    })
    const ruleText = matched ? '' : snapshot.roomSettings ? describeFriendRoomRules(snapshot.roomSettings) : ''
    ui.outlinedLabel(ruleText, cx, top - 70, 19, {
      width: Math.min(740, safeWidth - 170), height: 30,
      color: new Color(225, 239, 226), outlineColor: new Color(34, 61, 54), outlineWidth: 2,
    })

    // Seat actions live inside their own cards. Reserve a separate footer for room actions.
    const ids: PlayerId[] = ['p1', 'p2', 'p3', 'p4']
    const viewerIndex = ids.indexOf(myPlayerId)
    const ordered = [0, 2, 1, 3].map(offset => ids[(viewerIndex + offset) % 4])
    const gapX = Math.min(16, safeWidth * 0.014)
    const cardWidth = Math.min(242, (safeWidth - 32 - 5 * gapX) / 4)
    const available = safeHeight - 210
    const cardHeight = Math.min(268, available)
    const y = top - 94 - available / 2
    const hostSeat = snapshot.hostPlayerId === undefined ? 'p1' : snapshot.hostPlayerId
    ordered.forEach((playerId, index) => {
      const x = cx + (index - 1.5) * (cardWidth + gapX) + (index < 2 ? -gapX : gapX)
      const mine = !observer && playerId === myPlayerId
      const team = ids.indexOf(playerId) % 2 === 0
      const seat = ui.panel(`FriendSeat-${playerId}`, x, y, cardWidth, cardHeight, {
        fill: team ? new Color(24, 71, 75, 234) : new Color(65, 53, 66, 234),
        stroke: mine ? new Color(251, 212, 112) : new Color(163, 189, 178, 135), lineWidth: mine ? 3 : 1, frame: 'panel',
      })
      const seatUi = new RuntimeUiFactory(seat)
      const isBot = bots.has(playerId)
      const offline = snapshot.offlineSeats?.includes(playerId)
      const tag = mine ? '我' : isBot ? '机器人' : members.has(playerId) ? '玩家' : '空位'
      const title = `${team ? 'A' : 'B'}队 · ${playerId.slice(1)}号 · ${tag}`
      const label = (text: string, pos: number, color = new Color(255, 238, 192)): void => {
        ui.outlinedLabel(text, 0, pos, compact ? 17 : 19, { parent: seat, width: cardWidth - 10, height: 24, color,
          outlineColor: new Color(27, 44, 44), outlineWidth: 2 })
      }
      label(title, cardHeight / 2 - 23)
      const footer = -cardHeight / 2 + 34
      const avatarY = 24
      const avatar = compact ? Math.min(52, cardHeight - 140) : 76
      const dual = Math.min(105, (cardWidth - 26) / 2)
      const pos = (dual + 10) / 2
      if (isBot || members.has(playerId)) {
        ui.image(`FriendAvatar-${playerId}`, this.defaultAvatar, 0, avatarY, avatar, avatar, seat)
        const ready = isBot || readyPlayers.has(playerId)
        label(matched ? '' : (hostSeat === playerId ? '房主 · ' : '') + (offline ? '离线保留' : ready ? '已准备' : '未准备'),
          footer + 43, ready ? new Color(143, 242, 189) : new Color(248, 227, 199))
        const remove = host && !mine && playerId !== hostSeat && !offline && (isBot ? canUseBots : canKickMembers && !ready)
        const change = canMove && !mine && !observer && !offline
        if (remove) this.coloredButton(seatUi, isBot ? '移除' : '移出', change ? -pos : 0, footer, dual, new Color(139, 73, 67),
          () => isBot ? this.lobby.removeBot(playerId) : this.lobby.kickMember(playerId), 17)
        if (change) {
          const accept = snapshot.swapFrom?.includes(playerId)
          const cancel = snapshot.swapTarget === playerId
          const swap = isBot ? 'bot' : accept ? 'accept' : cancel ? 'cancel' : 'request'
          this.coloredButton(seatUi, accept ? '同意换座' : cancel ? '取消换座' : '换座', remove ? pos : 0, footer,
            remove ? dual : Math.min(138, cardWidth - 20), accept ? gold : green,
            () => this.lobby.sendRoomIntent('sitDown', { playerId, swap }), 17).name = `FriendSwap-${playerId}`
        }
        return
      }
      if (matched) return
      const addBot = host && canUseBots ? () => this.lobby.addBot(playerId) : undefined
      const addHit = seatUi.outlinedLabel('＋', 0, avatarY, 42, { width: 50, height: 48, color: new Color(223, 240, 220) })
      if (addBot && addHit.node) seatUi.makeInteractive(addHit.node, addBot, 0.96)
      const sitWidth = 62
      const addWidth = canMove ? Math.min(114, cardWidth - sitWidth - 26) : Math.min(132, cardWidth - 16)
      this.coloredButton(seatUi, '添加机器人', canMove ? -(sitWidth + 10) / 2 : 0, footer, addWidth, green, addBot, 17).name = `FriendAddBot-${playerId}`
      if (canMove) this.coloredButton(seatUi, observer ? '坐下' : '换座', (addWidth + 10) / 2, footer, sitWidth,
        green, () => this.lobby.sitDown(playerId), 17)
    })

    const isReady = readyPlayers.has(myPlayerId)
    const humansReady = snapshot.members.filter(playerId => !bots.has(playerId)).every(playerId => readyPlayers.has(playerId))
    const canStart = !snapshot.observerWaiting && occupied.size === 4 && humansReady && !snapshot.offlineSeats?.length
    if (gameStartPending) {
      return
    }
    const showReady = !observer && snapshot.lobbyReadyRequired !== false
    const actionCount = Number(Boolean(invite)) + Number(showReady) + Number(host && canStart) + Number(canWatch && !observer)
    const actionWidth = Math.min(168, safeWidth * 0.145)
    const gap = 16
    let actionIndex = 0
    const nextX = (): number => cx + (actionIndex++ - (actionCount - 1) / 2) * (actionWidth + gap)
    if (invite) this.coloredButton(ui, '邀请好友', nextX(), actionY, actionWidth, new Color(45, 157, 102), invite)
    if (canWatch && !observer) this.coloredButton(ui, '进入观战位', nextX(), actionY, actionWidth, new Color(45, 157, 102), () => this.lobby.standUp())
    if (showReady) {
      this.coloredButton(ui, isReady ? '取消准备' : '准备', nextX(), actionY, actionWidth, isReady ? new Color(78, 105, 102) : new Color(222, 165, 50), () => {
        if (isReady) this.lobby.cancelLobbyReady()
        else this.lobby.setLobbyReady()
      })
    }
    if (host && canStart) {
      this.coloredButton(ui, '开始游戏', nextX(), actionY, actionWidth, new Color(222, 165, 50), () => this.lobby.startGame())
    }
    const emptyCount = Math.max(0, 4 - occupied.size)
    const status = snapshot.error || (snapshot.observerWaiting ? '观战缓冲中 · 等待延迟画面' : observer ? '观战位 · 点空位下方的「坐下」入座'
      : snapshot.swapFrom?.length ? `${snapshot.swapFrom.map(id => id.slice(1)).join('、')} 号申请换座，点击「同意换座」确认`
      : snapshot.swapTarget ? '换座申请已发送，等待对方同意（60 秒内有效）'
      : snapshot.offlineSeats?.length ? '等待离线玩家重新连接'
      : bots.size ? '好友优先坐空位，满桌时机器人自动让座'
      : emptyCount ? '同队为搭档，点击座位下方的按钮调整位置'
      : host ? canStart ? '全员已准备，可以开始' : '等待其他玩家准备' : '等待房主开始')
    // Guests also have a ready button at x=0. Put the explanation on its own
    // line; sharing actionY used to paint the waiting copy on top of the button.
    ui.outlinedLabel(status, cx, actionY - 54, 19, {
      width: safeWidth - 50, height: 32,
      color: new Color(247, 232, 185), outlineColor: new Color(46, 55, 40), outlineWidth: 2,
    })
  }

  private compactButton (ui: RuntimeUiFactory, text: string, x: number, y: number, width: number, action: () => void): void {
    const node = ui.button('CompactButton', text, x, width, 42, 22, {
      fill: new Color(26, 51, 56, 224), pressedFill: new Color(52, 83, 72, 240), stroke: new Color(241, 207, 101, 245), textColor: new Color(255, 240, 181), textOutlineWidth: 2, frame: 'control',
    })
    node.setPosition(new Vec3(x, y, 0))
    node.on(Node.EventType.TOUCH_END, action)
  }

  private coloredButton (ui: RuntimeUiFactory, text: string, x: number, y: number, width: number, fill: Color, action?: () => void, fontSize = 20): Node {
    const node = ui.button('ColoredButton', text, x, width, 44, fontSize, {
      fill, disabled: !action, pressedFill: new Color(Math.max(0, fill.r - 28), Math.max(0, fill.g - 28), Math.max(0, fill.b - 28), fill.a),
      stroke: new Color(255, 235, 151, 255), textColor: new Color(255, 252, 224), textOutlineColor: new Color(43, 58, 37, 255), textOutlineWidth: 3, frame: 'control',
    })
    node.setPosition(new Vec3(x, y, 0))
    if (action) node.on(Node.EventType.TOUCH_END, action)
    return node
  }
}
