import { _decorator, Component, Game, game, Node, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc'
import { loadGameAsset } from '../services/GameAssetLoader'
import { SequenceAtlasStore, type LoadedSequence } from '../effects/SequenceAtlasStore'

export const SHOP_ENTRY_ANIMATION = Object.freeze({ frames: 90, fps: 30, duration: 3,
  artworkScale: .8, verticalOffset: 11, posterPath: 'effects/authored-v1/shop/poster/texture' })
type Options = { width: number, height: number, allowed: () => boolean, clock: { elapsed: number }, pressTarget: Node, fallback: Node }

/** The supplied transparent artwork only; the lobby owns its label and click target. */
@_decorator.ccclass('ShopEntryAnimation')
export class ShopEntryAnimation extends Component {
  private readonly store = new SequenceAtlasStore()
  private options: Options | null = null
  private sprite: Sprite | null = null
  private sequence: LoadedSequence | null = null
  private poster: SpriteFrame | null = null
  private posterTexture: Texture2D | null = null
  private cancelPoster: (() => void) | null = null
  private loading = false
  private failed = false
  private disposed = false
  private foreground = true
  private lastFrame = 0
  private preference: { matches: boolean } | null = null

  public init (options: Options): void {
    this.options = options
    if (typeof globalThis.matchMedia === 'function') this.preference = globalThis.matchMedia('(prefers-reduced-motion: reduce)')
    const transform = this.getComponent(UITransform) ?? this.addComponent(UITransform)
    const sprite = this.getComponent(Sprite) ?? this.addComponent(Sprite)
    if (!transform || !sprite) return
    transform.setContentSize(options.width, options.height)
    transform.setAnchorPoint(.5, .5)
    this.sprite = sprite; sprite.sizeMode = Sprite.SizeMode.CUSTOM; sprite.trim = false; sprite.enabled = false
    this.cancelPoster = loadGameAsset(SHOP_ENTRY_ANIMATION.posterPath, Texture2D, (error, texture) => {
      if (this.disposed || !this.isValid || !this.node.isValid || error || !texture || texture.width !== 256 || texture.height !== 256) return
      texture.addRef(); this.posterTexture = texture
      this.poster = new SpriteFrame(); this.poster.reset({ texture }); this.poster.packable = false
      this.paint(this.lastFrame)
    })
  }

  protected onEnable (): void { this.foreground = true; game.on(Game.EVENT_HIDE, this.hide, this); game.on(Game.EVENT_SHOW, this.show, this) }
  protected onDisable (): void { game.off(Game.EVENT_HIDE, this.hide, this); game.off(Game.EVENT_SHOW, this.show, this); this.reset() }
  private hide (): void { this.foreground = false; this.reset() }
  private show (): void { this.foreground = true }
  private reset (): void { if (this.options) this.options.clock.elapsed = 0; this.paint(0) }

  protected update (dt: number): void {
    const o = this.options
    if (!o || this.disposed || !this.sprite) return
    const allowed = this.foreground && !this.preference?.matches && o.allowed() && o.pressTarget.scale.x >= .999
    if (allowed && !this.sequence && !this.loading && !this.failed) {
      this.loading = true
      void this.store.load('shop').then(success => {
        if (this.disposed) return
        this.loading = false
        const sequence = success ? this.store.get('shop', 'shop') : null
        this.failed = !sequence || sequence.frames.length !== SHOP_ENTRY_ANIMATION.frames || sequence.fps !== SHOP_ENTRY_ANIMATION.fps
        if (!this.failed) this.sequence = sequence
      })
    }
    if (!allowed || !this.sequence || !Number.isFinite(dt) || dt < 0 || dt > .25) { this.reset(); return }
    o.clock.elapsed = (o.clock.elapsed + dt) % SHOP_ENTRY_ANIMATION.duration
    // Snap round-off at the wrap, retaining F89 for its full 1/30 second.
    if (o.clock.elapsed + 1e-9 >= SHOP_ENTRY_ANIMATION.duration) o.clock.elapsed = 0
    this.paint(Math.min(SHOP_ENTRY_ANIMATION.frames - 1, Math.floor((o.clock.elapsed + 1e-9) * SHOP_ENTRY_ANIMATION.fps)))
  }

  private paint (index: number): void {
    if (!this.sprite?.isValid) return
    this.lastFrame = index
    const frame = index === 0 && this.poster ? this.poster : this.sequence?.frames[index]
    if (!frame) return
    this.sprite.spriteFrame = frame; this.sprite.enabled = true
    // Transparent animation must replace the old chick, avoiding a double silhouette.
    if (this.options?.fallback.isValid) this.options.fallback.active = false
  }

  protected onDestroy (): void {
    this.disposed = true; this.onDisable()
    this.cancelPoster?.(); this.cancelPoster = null
    if (this.sprite?.isValid) { this.sprite.spriteFrame = null; this.sprite.enabled = false }
    this.store.dispose(); this.sequence = null
    this.poster?.destroy(); this.poster = null
    this.posterTexture?.decRef(); this.posterTexture = null
    this.options = null
  }
}

export function attachShopEntryAnimation (parent: Node, options: Options): void {
  const node = new Node('ShopEntryAnimation'); node.parent = parent; node.layer = parent.layer
  node.setPosition(0, options.height / SHOP_ENTRY_ANIMATION.artworkScale / 70 * SHOP_ENTRY_ANIMATION.verticalOffset, 0)
  node.addComponent(ShopEntryAnimation)?.init(options)
}
