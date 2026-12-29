import { _decorator, Component, EventTouch, Game, game, Input, input, Node, UITransform, Vec3 } from 'cc'
import { TAP_SEQUENCE_ORDER } from './AuthoredEffectPolicy'
import { EffectHandle, type EffectCancelReason } from './EffectHandle'
import { SequenceAtlasStore } from './SequenceAtlasStore'
import { SequenceFramePlayer } from './SequenceFramePlayer'
import { TransientEffectNodePool } from './TransientEffectNodePool'

const MAX_ACTIVE_TAPS = 8

/** Global decorative feedback observes input without swallowing buttons or hand gestures. */
@_decorator.ccclass('TapFeedbackController')
export class TapFeedbackController extends Component {
  private readonly store = new SequenceAtlasStore()
  private readonly pool = new TransientEffectNodePool()
  private readonly active = new Set<EffectHandle>()
  private root: Node | null = null
  private allowed: () => boolean = () => false
  private next = 0
  private foreground = true

  public init (allowed: () => boolean): void {
    this.allowed = allowed
    if (this.root) return
    this.root = new Node('TapFeedbackRoot'); this.root.parent = this.node; this.root.layer = this.node.layer
    this.root.addComponent(UITransform)
    this.pool.registerType('tap', () => { const node = new Node('TapFeedback'); node.addComponent(SequenceFramePlayer); return node })
    void this.store.load('tap')
  }

  protected onEnable (): void {
    input.on(Input.EventType.TOUCH_START, this.touch, this)
    game.on(Game.EVENT_HIDE, this.hide, this); game.on(Game.EVENT_SHOW, this.show, this)
  }

  protected onDisable (): void {
    input.off(Input.EventType.TOUCH_START, this.touch, this)
    game.off(Game.EVENT_HIDE, this.hide, this); game.off(Game.EVENT_SHOW, this.show, this)
    this.cancelAll('skipped')
  }

  private touch (event: EventTouch): void {
    if (!this.foreground || !this.allowed() || !this.root?.isValid) return
    const sequence = this.store.get('tap', TAP_SEQUENCE_ORDER[this.next])
    if (!sequence) { void this.store.load('tap'); return }
    this.next = (this.next + 1) % TAP_SEQUENCE_ORDER.length
    if (this.active.size >= MAX_ACTIVE_TAPS) this.active.values().next().value?.cancel('replaced')
    this.root.setSiblingIndex(this.node.children.length - 1)
    const location = event.getUILocation()
    const local = this.root.getComponent(UITransform)!.convertToNodeSpaceAR(new Vec3(location.x, location.y, 0))
    const node = this.pool.acquire('tap')
    node.parent = this.root; node.layer = this.root.layer
    node.setPosition(local); node.setScale(new Vec3(.75, .75, 1))
    const player = node.getComponent(SequenceFramePlayer)!
    const handle = new EffectHandle(() => { player.clear(); this.pool.release(node) })
    this.active.add(handle); handle.onFinish(() => this.active.delete(handle))
    player.play(sequence, handle)
  }

  protected update (): void { if (!this.allowed()) this.cancelAll('quality-off') }
  private hide (): void { this.foreground = false; this.cancelAll('skipped') }
  private show (): void { this.foreground = true }
  private cancelAll (reason: EffectCancelReason): void { Array.from(this.active).forEach(handle => handle.cancel(reason)) }

  protected onDestroy (): void {
    this.onDisable(); this.pool.clear(); this.store.dispose()
    if (this.root?.isValid) this.root.destroy()
    this.root = null
  }
}
