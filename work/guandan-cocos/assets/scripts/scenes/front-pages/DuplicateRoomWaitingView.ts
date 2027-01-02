import { Color, Node, Vec3 } from 'cc'
import type { LobbyController, LobbySnapshot } from '../../network/LobbyController'
import type { DuplicateSeat } from '../../network/DuplicateRoomModel'
import type { ScreenAdapter } from '../../ui/ScreenAdapter'
import { RuntimeUiFactory } from '../../ui/RuntimeUiFactory'
import { showFriendRoomRulesModal } from './FriendRoomRulesModal'
import { defaultProfileAsset } from '../../services/DefaultProfileFrames'

const RED = new Color(121, 42, 53, 225)
const BLUE = new Color(38, 69, 120, 225)
const GOLD = new Color(216, 166, 58)
const GREEN = new Color(46, 133, 91)
export const duplicateButton = (ui: RuntimeUiFactory, title: string, x: number, y: number, width: number, fill: Color, action?: () => void, height = 60): Node => {
  const n = ui.button('DuplicateButton', title, x, width, height, width < 108 ? 17 : 20, { fill, disabled: !action,
    stroke: new Color(226, 214, 172), textColor: new Color(255, 247, 215), textOutlineColor: new Color(35, 40, 44), frame: 'control' })
  n.setPosition(new Vec3(x, y, 0)); if (action) n.on(Node.EventType.TOUCH_END, action)
  return n
}

/** Eight-seat ready page. No card data, platform requests or room mutation live here. */
export const renderDuplicateWaiting = (ui: RuntimeUiFactory, screen: ScreenAdapter, lobby: LobbyController,
  snapshot: LobbySnapshot, leave: () => void, invite?: () => void, avatar = 'ui/common/default-avatar/texture'): void => {
  const d = snapshot.duplicate!
  const width = screen.safeSize().x, height = screen.safeSize().y
  const cx = screen.safeLeftX(width / 2)
  const compact = height < 510
  const top = screen.safeTopY(32), bottom = screen.safeBottomY(62)
  ui.panel('DuplicateBackdrop', cx, screen.safeTopY(height / 2), width, height, { fill: new Color(18, 37, 47, 246), lineWidth: 0 })
  duplicateButton(ui, '返回', screen.safeLeftX(58), top, 88, new Color(34, 62, 65), leave, 44)
  duplicateButton(ui, '规则', screen.safeLeftX(158), top, 88, new Color(34, 62, 65), () => showFriendRoomRulesModal(ui.parent, screen, 'duplicate'), 44)
  ui.outlinedLabel(`复式私人房  ${snapshot.roomId}`, cx, top, 26, { width: Math.min(420, width - 430), height: 42 })
  if (!compact) ui.outlinedLabel(`${d.configuredRounds}局 · 同牌双桌 · 胜方3/2/1分，负方0分`, cx, top - 40, 19, { width: width * 0.75, height: 28 })
  const gutter = 10, middle = width < 950 ? 66 : 90
  const colWidth = Math.min(230, (width - middle - 52) / 4)
  const left = cx - middle / 2 - colWidth * 1.5 - gutter
  const xs = [left, left + colWidth + gutter, cx + middle / 2 + colWidth / 2, cx + middle / 2 + colWidth * 1.5 + gutter]
  const gridTop = screen.safeTopY(compact ? 62 : 96)
  const center = (gridTop + bottom + 34) / 2
  const rowH = Math.min(190, (gridTop - bottom - 44) / 2)
  const rowYs = [center + rowH / 2 + 5, center - rowH / 2 - 5]
  const order: DuplicateSeat[][] = [['p1', 'p3', 'p2', 'p4'], ['p6', 'p8', 'p5', 'p7']]
  order.forEach((seats, row) => {
    const y = rowYs[row]
    ui.outlinedLabel(row ? 'B桌' : 'A桌', cx, y + 10, 28, { width: middle - 10, height: 42 })
    ui.outlinedLabel('VS', cx, y - 27, 26, { width: 70, height: 38, color: new Color(247, 211, 112) })
    seats.forEach((id, col) => {
      const s = d.slots.find(s => s.seat === id)!, x = xs[col], mine = id === d.mySeat
      ui.panel(`DuplicateSeat-${id}`, x, y, colWidth, rowH, { fill: s.team === 'red' ? RED : BLUE,
        stroke: mine ? new Color(255, 225, 122) : new Color(140, 160, 175), lineWidth: mine ? 3 : 1, frame: 'panel' })
      const locked = Boolean(snapshot.gameStartPending)
      const by = y - rowH / 2 + 27
      const small = rowH < 136
      const buttonW = (colWidth - 24) / 2
      const offset = (buttonW + 8) / 2
      ui.outlinedLabel(`${s.team === 'red' ? '红队' : '蓝队'} · ${s.direction}${mine ? ' · 我' : ''}`, x, y + rowH / 2 - 16, 17, { width: colWidth - 8, height: 22 })
      if (s.occupied) {
        const faceSize = Math.min(50, rowH - 90)
        const cy = y + 12
        const detail = !s.online ? '离线保留' : s.ready ? '已准备' : '未准备'
        const badge = s.host ? '房主' : s.bot ? '机器人' : ''
        const showFace = faceSize >= 32
        const tx = x + (showFace ? faceSize / 2 + 4 : 0)
        const tw = colWidth - (showFace ? faceSize + 26 : 12)
        if (showFace) ui.image(`DuplicateAvatar-${id}`, s.bot ? defaultProfileAsset(s.name) || avatar : avatar, x - colWidth / 2 + faceSize / 2 + 9, cy, faceSize, faceSize)
        ui.outlinedLabel(small ? `${s.name} · ${detail}` : s.name, tx, small ? cy : cy + 12, 17, { width: tw, height: 22 })
        if (!small) ui.outlinedLabel([badge, detail].filter(Boolean).join(' · '), tx, cy - 12, 16, { width: tw, height: 22 })
        const remove = s.bot && snapshot.isRoomHost && !locked
        const swap = s.bot ? 'bot' : s.swapFrom ? 'accept' : s.swapTarget ? 'cancel' : 'request'
        const change = d.mySeat && !mine && !locked && s.online
        if (remove) duplicateButton(ui, '移除', x - (change ? offset : 0), by, buttonW, RED,
          () => lobby.sendRoomIntent('removeBot', { duplicateSeat: id }), 44)
        if (change) duplicateButton(ui, s.swapFrom ? '同意换座' : s.swapTarget ? '取消换座' : '换座', x + (remove ? offset : 0),
          by, remove ? buttonW : colWidth - 24, s.swapFrom ? GOLD : GREEN,
          () => lobby.sendRoomIntent('sitDown', { duplicateSeat: id, swap }), 44).name = `DuplicateSwap-${id}`
      } else {
        const addBot = snapshot.isRoomHost && !locked ? () => lobby.sendRoomIntent('addBot', { duplicateSeat: id }) : undefined
        duplicateButton(ui, d.mySeat ? '换座' : '坐下', small ? x + offset : x, small ? by : by + 54, small ? buttonW : colWidth - 24,
          GREEN, locked ? undefined : () => lobby.sendRoomIntent('sitDown', { duplicateSeat: id }), 44).name = `DuplicateSit-${id}`
        duplicateButton(ui, '添加机器人', small ? x - offset : x, by, small ? buttonW : colWidth - 24, GREEN, addBot, 44).name = `DuplicateAddBot-${id}`
      }
    })
  })
  const locked = Boolean(snapshot.gameStartPending)
  const actions = [
    { title: '邀请好友', fill: GREEN, action: invite },
    { title: d.mySeat ? '站起换座' : '观战位', fill: GREEN, action: d.mySeat ? () => lobby.sendRoomIntent('standUp') : undefined },
    { title: snapshot.isRoomHost && d.canStart ? '开始游戏' : d.ready ? '取消准备' : '准备', fill: GOLD,
      action: snapshot.isRoomHost && d.canStart ? () => lobby.startGame() : d.mySeat ? () => lobby.sendRoomIntent(d.ready ? 'cancelLobbyReady' : 'setLobbyReady') : undefined },
    ...(snapshot.isRoomHost ? [{ title: '补齐机器人', fill: GREEN, action: () => lobby.sendRoomIntent('fillBots') }] : []),
  ]
  const buttonW = Math.min(176, (width - 100) / actions.length - 16)
  actions.forEach((a, i) => duplicateButton(ui, locked ? '确认中…' : a.title, cx + (i - (actions.length - 1) / 2) * (buttonW + 16), bottom, buttonW, a.fill, locked ? undefined : a.action, 46))
  ui.outlinedLabel(snapshot.error || (locked ? '平台确认开局，请稍候' : d.slots.some(s => s.swapFrom)
    ? '有牌友申请换座，点击「同意换座」确认' : '点「换座」调整位置，满桌时机器人自动让座'), cx, screen.safeBottomY(18), 17, { width: width - 40, height: 26 })
}
