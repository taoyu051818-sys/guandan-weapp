import { drawUiFrame } from './UiFrameStyle'
import { Color, Graphics, type Label, Node, Tween, tween, UITransform, Vec3 } from 'cc'
import type { Card, Player, PlayerId, TributeState } from '../core/generated'
import { createTableHudLabel } from './TableGameHudFoundation'
import type { TableHudPlacement } from './TableHudLayoutPolicy'

const shortName = (name: string): string => Array.from(name).slice(0, 4).join('')
export const tributeInfoText = (tribute: TributeState | null, players: Record<PlayerId, Player>, phase: string): string => {
  if (phase !== 'tribute' || !tribute) return ''
  const title = tribute.isAntiTribute ? '抗贡成立' : tribute.phase === 'tributing' ? '进贡阶段' : tribute.phase === 'returning' ? '还牌阶段' : '贡还完成'
  if (tribute.isAntiTribute || tribute.phase === 'done') return title
  const returning = tribute.phase === 'returning'
  const rows = tribute.actions.map(action => {
    const from = players[returning ? action.to : action.from].name
    const to = players[returning ? action.from : action.to].name
    return `${shortName(from)} 给 ${shortName(to)}`
  })
  return [title, ...rows].join('\n')
}

export type TributeReveal = {
  tribute: TributeState
  players: Record<PlayerId, Player>
  until: number
  animate: boolean
}

// Use only the viewer-safe snapshot. A partial double exchange is never a public notice.
export const publicTributeRows = ({ tribute, players }: TributeReveal) => {
  const returning = tribute.phase === 'done'
  if (tribute.isAntiTribute || (!returning && tribute.phase !== 'returning')) return []
  const rows = tribute.actions.map(a => ({
    giver: shortName(players[returning ? a.to : a.from].name),
    receiver: shortName(players[returning ? a.from : a.to].name),
    card: returning ? a.returnCard : a.card,
  }))
  return rows.every(row => row.card?.rank) ? rows : []
}

const face = (card: Card): string => card.rank === 'Big' ? '大王' : card.rank === 'Small' ? '小王'
  : ({ spade: '黑桃', heart: '红桃', club: '梅花', diamond: '方块', joker: '' })[card.suit] + '\n' + card.rank

const plaque = (parent: Node, name: string, width: number, height: number, color: Color): Node => {
  const n = new Node(name)
  n.parent = parent
  n.addComponent(UITransform).setContentSize(width, height)
  const g = n.addComponent(Graphics)
  g.fillColor = color
  g.strokeColor = new Color(230, 195, 122)
  g.lineWidth = 2
  drawUiFrame(g, -width / 2, -height / 2, width, height)
  g.fill()
  g.stroke()
  return n
}

/** Non-interactive tribute information anchored beneath the partner, away from the operation lane. */
export class TableTributeInfoView {
  private label: Label | null = null
  private panel: Node | null = null
  private placement: TableHudPlacement | null = null
  private until = 0
  private readonly moving: Node[] = []
  public mount (parent: Node): void {
    this.label = createTableHudLabel(parent, 'TributeInfo', 240, 78, 20, new Color(249, 236, 191))
    this.label.lineHeight = 24
    this.label.node.active = false
  }
  public render (text: string, reveal?: TributeReveal): void {
    if (!this.label) return
    const rows = reveal && reveal.until > Date.now() ? publicTributeRows(reveal) : []
    this.label.string = text
    this.label.node.active = Boolean(text) && !rows.length
    if (this.panel && rows.length && reveal && Math.abs(reveal.until - this.until) < 500) return
    this.clearPanel()
    if (!reveal || !rows.length || !this.label.node.parent) return
    this.until = reveal.until
    const height = 56 + rows.length * 70
    const panel = this.panel = plaque(this.label.node.parent, 'TributeAnnouncement', 470, height, new Color(11, 42, 47, 247))
    const gold = new Color(255, 224, 151)
    const white = new Color(255, 250, 232)
    createTableHudLabel(panel, 'Title', 260, 34, 24, gold, 0, height / 2 - 25).string =
      reveal.tribute.phase === 'done' ? '还贡公示' : '进贡公示'
    rows.forEach(({ giver, receiver, card }, i) => {
      if (!card) return
      const y = height / 2 - 79 - i * 70
      createTableHudLabel(panel, 'Giver', 126, 32, 22, white, -152, y).string = giver
      createTableHudLabel(panel, 'Receiver', 126, 32, 22, white, 152, y).string = receiver
      const arrow = panel.getComponent(Graphics)!
      arrow.strokeColor = gold
      for (const x of [-61, 61]) {
        arrow.moveTo(x - 14, y)
        arrow.lineTo(x + 12, y)
        arrow.lineTo(x + 4, y + 7)
        arrow.moveTo(x + 12, y)
        arrow.lineTo(x + 4, y - 7)
        arrow.stroke()
      }
      const tile = plaque(panel, 'PublicCard', 64, 58, new Color(255, 250, 235))
      const red = card.suit === 'heart' || card.suit === 'diamond' || card.rank === 'Big'
      const label = createTableHudLabel(tile, 'CardFace', 60, 54, 22, red ? new Color(194, 45, 44) : new Color(24, 36, 51))
      label.outlineWidth = 0
      label.lineHeight = 24
      label.string = face(card)
      tile.setPosition(new Vec3(0, y, 2))
      if (reveal.animate && reveal.until - Date.now() > 650) {
        tile.setPosition(new Vec3(-106, y + 10, 2))
        tile.setScale(new Vec3(0.18, 0.18, 1))
        this.moving.push(tile)
        tween(tile).delay(i * 0.1).to(0.36, { position: new Vec3(0, y, 2), scale: new Vec3(1, 1, 1) }, { easing: 'quadOut' }).start()
      }
    })
    if (this.placement) this.layout(this.placement)
  }
  private clearPanel (): void {
    this.moving.splice(0).forEach(node => Tween.stopAllByTarget(node))
    this.panel?.destroy()
    this.panel = null
  }
  public layout (partner: TableHudPlacement): void {
    this.placement = partner
    this.panel?.setPosition(new Vec3(0, Math.max(0, partner.y - 172 * partner.scale), 20))
    this.panel?.setScale(new Vec3(partner.scale, partner.scale, 1))
    this.label?.node.setPosition(new Vec3(partner.x, partner.y - 98 * partner.scale, 12))
    this.label?.node.setScale(new Vec3(partner.scale, partner.scale, 1))
  }
  public dispose (): void {
    this.clearPanel()
    this.label?.node.destroy()
    this.label = null
    this.placement = null
  }
}
