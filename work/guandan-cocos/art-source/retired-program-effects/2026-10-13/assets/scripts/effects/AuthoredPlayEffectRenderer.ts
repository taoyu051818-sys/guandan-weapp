import { Game, game, Node, UITransform, Vec3 } from 'cc'
import { authoredGroupForKey, fitAuthoredPlacement, authoredPlayProfile } from './AuthoredEffectPolicy'
import { EffectHandle } from './EffectHandle'
import type { EffectRenderContext } from './EffectRenderContext'
import type { EffectRenderer } from './EffectRenderer'
import { SequenceAtlasStore } from './SequenceAtlasStore'
import { SequenceFramePlayer } from './SequenceFramePlayer'

/** User-supplied play sequences; legacy placeholder keys remain rejected. */
export class AuthoredPlayEffectRenderer implements EffectRenderer {
  private readonly store = new SequenceAtlasStore()
  private foreground = true
  private readonly hide = (): void => { this.foreground = false }
  private readonly show = (): void => { this.foreground = true }

  public constructor () { game.on(Game.EVENT_HIDE, this.hide); game.on(Game.EVENT_SHOW, this.show) }

  public supports (context: EffectRenderContext): boolean {
    return this.foreground && context.quality !== 'off' && Boolean(context.event) &&
      authoredPlayProfile(context.event!.action.type)?.key === context.profile.key
  }

  public prepare (context: EffectRenderContext): Promise<boolean> {
    const group = authoredGroupForKey(context.profile.key)
    return group && this.supports(context) ? this.store.load(group) : Promise.resolve(false)
  }

  public render (context: EffectRenderContext): EffectHandle {
    const group = authoredGroupForKey(context.profile.key)
    if (!group || !this.supports(context)) return EffectHandle.completed('unavailable')
    const sequence = this.store.get(group, group)
    if (!sequence) return EffectHandle.completed('unavailable')
    const key = `authored-sequence:${group}`
    if (!context.nodePool.hasType(key)) context.nodePool.registerType(key, () => {
      const node = new Node(key); node.addComponent(SequenceFramePlayer)
      return node
    })
    const node = context.nodePool.acquire(key)
    const root = context.roots.topRoot
    node.parent = root; node.layer = root.layer
    const position = context.targetWorldPosition ?? context.event!.targetWorldPosition
    const transform = root.getComponent(UITransform)
    const local = transform?.convertToNodeSpaceAR(position) ?? position.clone()
    const placement = fitAuthoredPlacement(group, local.x, local.y, transform?.width, transform?.height)
    node.setPosition(new Vec3(placement.x, placement.y, 0))
    node.setScale(new Vec3(placement.scale, placement.scale, 1))
    const player = node.getComponent(SequenceFramePlayer)!
    const handle = new EffectHandle(() => { player.clear(); context.nodePool.release(node) })
    // All six/five real cards have landed. Reveal them before decorative playback.
    context.event?.onFlightFinish?.()
    player.play(sequence, handle)
    return handle
  }

  public dispose (): void { game.off(Game.EVENT_HIDE, this.hide); game.off(Game.EVENT_SHOW, this.show); this.store.dispose() }
}
