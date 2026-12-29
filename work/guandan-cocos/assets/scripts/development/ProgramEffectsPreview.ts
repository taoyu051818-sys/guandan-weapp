import { _decorator, Color, Component, Label, Node, ResolutionPolicy, Sprite, SpriteFrame, Texture2D, UITransform, Vec3, view } from 'cc'
import { PlayType, type Card, type PlayAction, type PlayerId } from '../core/generated'
import { EffectController } from '../effects/EffectController'
import type { EffectQuality } from '../effects/EffectTypes'
import { loadGameAssetAsync } from '../services/GameAssetLoader'
import { PlayAreaController } from '../ui/PlayAreaController'

const { ccclass } = _decorator
const TYPES = [PlayType.TripleWithPair, PlayType.Straight, PlayType.StraightFlush, PlayType.Bomb, PlayType.Plate, PlayType.Tube, PlayType.Bomb, PlayType.Bomb, PlayType.Bomb] as const
const LABELS = ['三带二', '顺子', '同花顺', '四炸', '钢板', '三连对', '六炸火球', '五炸 V07', '七炸 B75']
const SEATS: PlayerId[] = ['p1', 'p4', 'p3', 'p2']

/** Review controls invoke the production controller and real card presentation. */
@ccclass('ProgramEffectsPreview')
export class ProgramEffectsPreview extends Component {
  private controller: EffectController | null = null
  private area: PlayAreaController | null = null
  private top: Node | null = null
  private status: Label | null = null
  private texture: Texture2D | null = null
  private frame: SpriteFrame | null = null
  private selection = 0
  private seat = 0
  private quality: EffectQuality = 'full'
  private generation = 0
  private repeat = false
  private readonly actions: PlayAction[] = []
  private request = 0
  private ready = false
  private disposed = false
  private sounds = 0
  private voices = 0
  private phase = '加载中'

  protected async start (): Promise<void> {
    view.setDesignResolutionSize(1280, 720, ResolutionPolicy.SHOW_ALL)
    this.node.layer = 1 << 25
    this.node.addComponent(UITransform).setContentSize(1280, 720)
    const table = this.child('Table'), flights = this.child('Flights')
    this.area = table.addComponent(PlayAreaController)
    this.top = this.child('Effects')
    this.controller = this.node.addComponent(EffectController)
    this.controller.setup(table, flights, this.top, () => { this.sounds++ }, () => { this.voices++ }, () => this.area?.collectCardBlastTargets() ?? [])
    this.controller.resetForRecovery(0)
    this.controller.configure(this.quality, false)
    this.label('新版牌型特效 · Cocos 实际出牌预览', 0, -163, 28)
    this.status = this.label('', 0, -242, 18)
    LABELS.forEach((label, i) => this.button(label, -568+i*142, -208, () => { this.selection = i; this.play() }))
    this.button('重新播放', -340, -288, () => this.play())
    this.button('切换座位', -170, -288, () => { this.seat = (this.seat+1)%4; this.play() })
    this.button('完整 / 精简', 0, -288, () => { this.quality = this.quality === 'full' ? 'reduced' : 'full'; this.play() })
    this.button('循环 / 单次', 170, -288, () => { this.repeat = !this.repeat; this.play() })
    this.button('播完本次', 340, -288, () => { this.repeat = false; this.unscheduleAllCallbacks() })
    this.label('同一出牌流程 · 触发即播放 · 每段独立播完 · 当前仅本地预览', 0, -330, 16)
    try {
      const texture = await loadGameAssetAsync('backgrounds/table-perspective-blue-v2/texture', Texture2D)
      if (this.disposed) return
      this.texture = texture; texture.addRef()
      const background = this.child('Background'); background.setSiblingIndex(0)
      const sprite = background.addComponent(Sprite); sprite.sizeMode = Sprite.SizeMode.CUSTOM
      this.frame = new SpriteFrame(); this.frame.texture = texture; sprite.spriteFrame = this.frame
      await this.controller.preloadResources()
      if (this.disposed) return
      this.ready = true; this.play()
    } catch (error) { this.phase = `加载失败：${String(error)}` }
  }

  private cards (): Card[] {
    const ranks = this.selection === 8 ? [3, 3, 3, 3, 3, 3, 3] as const : this.selection === 7 ? [3, 3, 3, 3, 3] as const : this.selection === 6 ? [3, 3, 3, 3, 3, 3] as const : this.selection === 5 ? [3, 3, 4, 4, 5, 5] as const : this.selection === 4 ? [3, 3, 3, 4, 4, 4] as const : this.selection === 0 ? [3, 3, 3, 4, 4] as const : this.selection === 3 ? [3, 3, 3, 3] as const : [3, 4, 5, 6, 7] as const
    const suits = ['spade', 'heart', 'club', 'diamond'] as const
    return ranks.map((rank, i) => ({ id: `review-${this.generation}-${i}`, rank, suit: this.selection === 2 ? 'spade' : suits[i%4], value: rank, isLevelCard: false }))
  }

  private play (): void {
    if (!this.ready || !this.controller || !this.area) return
    const request = ++this.request
    this.unscheduleAllCallbacks()
    const start = (): void => {
      if (this.disposed || request !== this.request || !this.controller || !this.area) return
      const generation = ++this.generation
      this.controller.configure(this.quality, false)
 this.phase = '播放中'
      const action: PlayAction = { playerId: SEATS[this.seat], type: TYPES[this.selection], cards: this.cards() }
      const target = this.area.getActionWorldPosition(action.playerId, 'p1', action.cards.length)
      const source = this.node.getComponent(UITransform)!.convertToWorldSpaceAR(
        [new Vec3(0, -200), new Vec3(-490, 50), new Vec3(0, 210), new Vec3(490, 50)][this.seat],
      )
      this.actions.push(action)
      this.controller.syncActions(this.actions, 'p1', () => source, () => target, this.area)
      this.area.render(this.actions, 'p1')
      this.controller.whenEffectsIdle().then(() => {
        if (this.disposed || generation !== this.generation) return
        this.phase = '播放完成'
        if (this.repeat && request === this.request) this.scheduleOnce(() => { if (request === this.request && !this.disposed) this.play() }, .65)
      })
    }
    start()
  }

  protected update (): void {
    const count = this.top?.children.filter(node => node.active && node.name.startsWith('Authored-')).length ?? 0
    if (this.status) this.status.string = `${LABELS[this.selection]}　${['自己', '左家', '对家', '右家'][this.seat]}　${this.quality === 'full' ? '完整' : '精简'}　${this.repeat ? '循环' : '单次'}　${this.phase}　活动特效 ${count}　播报 ${this.voices} / 音效 ${this.sounds}`
  }
  private child (name: string): Node { const node = new Node(name); node.parent = this.node; node.layer = this.node.layer; node.addComponent(UITransform).setContentSize(1280, 720); return node }
  private label (text: string, x: number, y: number, size: number): Label {
    const node = this.child(text || 'Status'); node.setPosition(x, y); node.getComponent(UITransform)!.setContentSize(1240, 38)
    const label = node.addComponent(Label); label.string = text; label.fontSize = size; label.lineHeight = size+5
    label.color = new Color(255, 242, 209); label.horizontalAlign = Label.HorizontalAlign.CENTER; label.verticalAlign = Label.VerticalAlign.CENTER
    return label
  }
  private button (text: string, x: number, y: number, callback: () => void): void {
    const label = this.label(`【${text}】`, x, y, 20); label.node.getComponent(UITransform)!.setContentSize(140, 42)
    label.node.on(Node.EventType.TOUCH_END, callback)
  }
  protected onDestroy (): void { this.disposed = true; this.request++; this.unscheduleAllCallbacks(); this.frame?.destroy(); this.texture?.decRef() }
}
