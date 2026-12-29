import { _decorator, Color, Component, Game, game, Label, Node, ResolutionPolicy, Sprite, SpriteFrame, Texture2D, UITransform, Vec3, view } from 'cc'
import type { Card } from '../core/generated'
import { SequenceAtlasStore, type LoadedSequence } from '../effects/SequenceAtlasStore'
import { sequenceFrameAt } from '../effects/AuthoredEffectPolicy'
import { createVfxCardSnapshot } from '../effects/VfxCardSnapshot'
import { loadGameAssetAsync } from '../services/GameAssetLoader'

const { ccclass } = _decorator
const POSITIONS = [[0, 86], [-384, 64], [0, 104], [384, 64]] as const

/** Separate review scene. It cannot log in, join a match or change a live game's state. */
@ccclass('FourBombV06Preview')
export class FourBombV06Preview extends Component {
  private readonly store = new SequenceAtlasStore()
  private sequence: LoadedSequence | null = null
  private sprite: Sprite | null = null
  private group: Node | null = null
  private status: Label | null = null
  private backgroundFrame: SpriteFrame | null = null
  private backgroundTexture: Texture2D | null = null
  private elapsed = 0
  private playing = true
  private speed = 1
  private frame = -1
  private seat = 0
  private disposed = false
  private readonly hide = (): void => { this.playing = false; this.refreshStatus() }

  protected async start (): Promise<void> {
    // Keep review controls visible inside the project's wide mobile web shell.
    view.setDesignResolutionSize(1280, 720, ResolutionPolicy.SHOW_ALL)
    game.on(Game.EVENT_HIDE, this.hide)
    this.node.layer = 1 << 25
    this.node.addComponent(UITransform).setContentSize(1280, 720)
    this.label('四炸 V06 · Cocos 试接预览', 0, 304, 28)
    this.status = this.label('正在加载图集…', 0, -245, 18)
    this.label('34 帧 / 30fps · 字体、模糊与插值为程序复现，待对照 AE 验收', 0, -325, 16)
    this.button('播放 / 暂停', -350, () => { this.playing = !this.playing; this.refreshStatus() })
    this.button('重新播放', -175, () => { this.elapsed = 0; this.paint(0); this.playing = true })
    this.button('下一帧', 0, () => { this.playing = false; this.elapsed = ((this.frame+1)%34)/30; this.paint((this.frame+1)%34) })
    this.button('慢放 / 原速', 175, () => { this.speed = this.speed === 1 ? .25 : 1; this.refreshStatus() })
    this.button('切换出牌位置', 350, () => { this.seat = (this.seat+1)%POSITIONS.length; this.place(); this.refreshStatus() })
    try {
      const [ready, texture] = await Promise.all([
        this.store.load('four-bomb-v06'),
        loadGameAssetAsync('backgrounds/table-perspective-blue-v2/texture', Texture2D),
      ])
      if (this.disposed) return
      if (!ready) throw new Error('四炸预览图集加载失败')
      this.sequence = this.store.get('four-bomb-v06', 'four-bomb-v06')
      this.backgroundTexture = texture; texture.addRef()
      const bg = this.child('PreviewTable'); bg.setSiblingIndex(0)
      bg.addComponent(UITransform).setContentSize(1280, 720)
      const background = bg.addComponent(Sprite); background.sizeMode = Sprite.SizeMode.CUSTOM
      this.backgroundFrame = new SpriteFrame(); this.backgroundFrame.texture = texture; background.spriteFrame = this.backgroundFrame
      this.group = this.child('PlayedFourBomb'); this.place()
      const cards: Card[] = (['spade', 'heart', 'club', 'diamond'] as const).map((suit, i) => ({ id: `v06-preview-${i}`, suit, rank: 3, value: 3, isLevelCard: false }))
      const snapshots = cards.map((card, index) => {
        const snapshot = createVfxCardSnapshot(this.group!, card, { width: 65.6, height: 94.4 })
        snapshot.node.setPosition((index-1.5)*33.6, 0)
        return snapshot
      })
      if (!(await Promise.all(snapshots.map(s => s.ready))).every(Boolean)) throw new Error('预览牌面加载失败')
      if (this.disposed || !this.group.isValid) return
      const fx = new Node('FourBombV06'); fx.parent = this.group; fx.layer = this.node.layer
      fx.addComponent(UITransform).setContentSize(512, 512)
      this.sprite = fx.addComponent(Sprite); this.sprite.sizeMode = Sprite.SizeMode.CUSTOM; this.sprite.trim = false
      const setLayers = (n: Node): void => { n.layer = this.node.layer; n.children.forEach(setLayers) }
      setLayers(this.group)
      this.elapsed = 0; this.paint(0)
    } catch (error) {
      if (!this.disposed && this.status) this.status.string = `加载失败：${String(error)}`
      this.playing = false
    }
  }

  protected update (dt: number): void {
    if (!this.playing || !this.sprite || !this.sequence || !Number.isFinite(dt) || dt < 0) return
    this.elapsed += dt*this.speed
    // Half-second transparent pause between complete 34-frame plays.
    if (this.elapsed >= 34/30+.5) this.elapsed %= 34/30+.5
    this.paint(sequenceFrameAt(this.elapsed, 30, 34) ?? 33)
  }

  private paint (frame: number): void {
    if (!this.sprite || !this.sequence) return
    this.frame = frame; this.sprite.spriteFrame = this.sequence.frames[frame]
    this.sprite.enabled = Boolean(this.sprite.spriteFrame); this.refreshStatus()
  }

  private place (): void { const [x, y] = POSITIONS[this.seat]; this.group?.setPosition(new Vec3(x, y, 0)) }
  private refreshStatus (): void {
    if (this.status && this.sequence) this.status.string = `F${String(Math.max(0, this.frame)).padStart(2, '0')} / F33　${this.playing ? '播放中' : '已暂停'}　${this.speed}×　${['参考位置', '左侧', '上方', '右侧'][this.seat]}`
  }
  private child (name: string): Node { const node = new Node(name); node.parent = this.node; node.layer = this.node.layer; return node }
  private label (text: string, x: number, y: number, size: number): Label {
    const node = this.child(text); node.setPosition(x, y); node.addComponent(UITransform).setContentSize(1180, 40)
    const label = node.addComponent(Label); label.string = text; label.fontSize = size; label.lineHeight = size+5; label.color = new Color(255, 242, 209)
    label.horizontalAlign = Label.HorizontalAlign.CENTER; label.verticalAlign = Label.VerticalAlign.CENTER
    return label
  }
  private button (text: string, x: number, click: () => void): void {
    const label = this.label(`【${text}】`, x, -285, 17)
    label.node.getComponent(UITransform)!.setContentSize(170, 42)
    label.node.on(Node.EventType.TOUCH_END, click)
  }
  protected onDestroy (): void {
    this.disposed = true; game.off(Game.EVENT_HIDE, this.hide)
    if (this.sprite) this.sprite.spriteFrame = null
    this.store.dispose(); this.backgroundFrame?.destroy(); this.backgroundTexture?.decRef()
  }
}
