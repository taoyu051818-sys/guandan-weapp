import { _decorator, Component, Game, game, Sprite, UITransform } from 'cc'
import { sequenceFrameAt } from './AuthoredEffectPolicy'
import type { EffectHandle } from './EffectHandle'
import type { LoadedSequence } from './SequenceAtlasStore'

/** Delta-time playback on a fixed original canvas; cropping never changes positioning. */
@_decorator.ccclass('SequenceFramePlayer')
export class SequenceFramePlayer extends Component {
  private sprite: Sprite | null = null
  private sequence: LoadedSequence | null = null
  private handle: EffectHandle | null = null
  private elapsed = 0
  private index = -1

  protected onEnable (): void { game.on(Game.EVENT_HIDE, this.hide, this) }
  protected onDisable (): void { game.off(Game.EVENT_HIDE, this.hide, this); this.handle?.cancel('skipped') }
  private hide (): void { this.handle?.cancel('skipped') }

  public play (sequence: LoadedSequence, handle: EffectHandle): void {
    this.clear()
    this.sequence = sequence; this.handle = handle
    const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform)
    if (!transform) { handle.cancel('unavailable'); return }
    transform.setContentSize(sequence.width, sequence.height)
    transform.setAnchorPoint(.5, .5)
    const sprite = this.getComponent(Sprite) ?? this.addComponent(Sprite)
    if (!sprite) { handle.cancel('unavailable'); return }
    this.sprite = sprite
    sprite.sizeMode = Sprite.SizeMode.CUSTOM
    // Restore sourceSize + trim offset rather than stretching each cropped cell.
    sprite.trim = false
    this.paint(0)
  }

  protected update (dt: number): void {
    if (!this.sequence || !this.handle?.isActive || !Number.isFinite(dt) || dt < 0) return
    this.elapsed += dt
    const index = sequenceFrameAt(this.elapsed, this.sequence.fps, this.sequence.frames.length)
    if (index === null) { this.handle.complete(); return }
    this.paint(index)
  }

  private paint (index: number): void {
    if (!this.sprite || !this.sequence || index === this.index) return
    this.index = index
    const frame = this.sequence.frames[index]
    this.sprite.spriteFrame = frame
    this.sprite.enabled = Boolean(frame)
  }

  public clear (): void {
    this.sequence = null; this.handle = null; this.elapsed = 0; this.index = -1
    if (this.sprite?.isValid) { this.sprite.enabled = false; this.sprite.spriteFrame = null }
  }

  protected onDestroy (): void {
    game.off(Game.EVENT_HIDE, this.hide, this)
    const handle = this.handle
    this.clear()
    handle?.cancel('destroyed')
  }
}
