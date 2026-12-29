import { _decorator, Color, Component, isValid, Node, Sprite, UIOpacity, UITransform } from 'cc'
import { EFFECT_LAYERS } from '../EffectDesignSystem'
import { EffectHandle } from '../EffectHandle'
import { createResponsiveEffectRoot, setEffectLayer, stopTree } from '../EffectPrimitives'
import { LegacyCoordinateAdapter } from '../LegacyCoordinateAdapter'
import type { TransientEffectNodePool } from '../TransientEffectNodePool'
import { AuthoredAssetUnavailableError, AuthoredEffectAssetLease } from './AuthoredEffectAssets'
import type { AuthoredEffectManifest } from './AuthoredEffectManifest'
import { parseAuthoredEffectManifest } from './AuthoredEffectManifestValidator'
import type { AuthoredEffectRuntimeOptions } from './AuthoredEffectRuntimeOptions'
import { applyPlaybackRate, createAuthoredSampleState, frameToMs, requirePositive, sampleAuthoredLayer, selectAuthoredLayers, type AuthoredSampleState } from './AuthoredEffectSampler'
import { AuthoredSpriteSequencePlayer } from './AuthoredSpriteSequencePlayer'
import type { AuthoredEffectEvent, AuthoredEffectLayer } from './AuthoredEffectTypes'

const { ccclass } = _decorator
const SPRITE_POOL_KEY = 'authored-runtime-v1.sprite'

type BoundLayer = {
  layer: AuthoredEffectLayer, node: Node, opacity: UIOpacity,
  sequence: AuthoredSpriteSequencePlayer | null, sample: AuthoredSampleState, applied: AuthoredSampleState,
}

/** One engine update callback per playback; no scheduler, global listener or per-layer Tween. */
@ccclass('AuthoredEffectClockV1')
class AuthoredEffectClock extends Component {
  public playback: AuthoredPlayback | null = null
  protected update (dt: number): void { this.playback?.advance(dt * 1000) }
  protected onDisable (): void { this.playback?.handle.cancel('destroyed') }
  protected onDestroy (): void { this.playback?.handle.cancel('destroyed'); this.playback = null }
}

const resetSprite = (node: Node): void => {
  node.active = false
  node.setPosition(0, 0, 0)
  node.setScale(1, 1, 1)
  node.setRotationFromEuler(0, 0, 0)
  const sprite = node.getComponent(Sprite)!
  sprite.enabled = false
  sprite.spriteFrame = null
  sprite.customMaterial = null
  sprite.color = new Color(255, 255, 255, 255)
  sprite.type = Sprite.Type.SIMPLE
  sprite.sizeMode = Sprite.SizeMode.CUSTOM
  sprite.trim = false
  node.getComponent(UIOpacity)!.opacity = 255
  const transform = node.getComponent(UITransform)!
  transform.setContentSize(1, 1)
  transform.setAnchorPoint(0.5, 0.5)
}

const ensurePool = (pool: TransientEffectNodePool): void => {
  if (pool.hasType(SPRITE_POOL_KEY)) return
  pool.registerType(SPRITE_POOL_KEY, () => {
    const node = new Node('AuthoredSprite')
    node.addComponent(UITransform)
    node.addComponent(Sprite)
    node.addComponent(UIOpacity)
    resetSprite(node)
    return node
  }, resetSprite)
}

class AuthoredPlayback {
  public readonly handle = new EffectHandle(() => this.cleanup())
  private root: Node | null = null
  private clock: AuthoredEffectClock | null = null
  private pool: TransientEffectNodePool | null = null
  private lease: AuthoredEffectAssetLease | null = null
  private manifest: AuthoredEffectManifest | null = null
  private readonly layers: BoundLayer[] = []
  private readonly acquired: Node[] = []
  private events: readonly AuthoredEffectEvent[] = []
  private nextEvent = 0
  private elapsedMs = 0
  private rate = 1
  private offsetX = 0
  private offsetY = 0
  private directionY = 1
  private effectId = '<unknown>'
  private report: ((key: string, error: unknown) => void) | undefined
  private onEvent: ((name: string) => void) | undefined

  public start (options: AuthoredEffectRuntimeOptions): EffectHandle {
    this.report = options.context.services?.reportError
    this.effectId = options.manifest?.effectId ?? '<unknown>'
    try {
      const manifest = parseAuthoredEffectManifest(options.manifest)
      this.manifest = manifest
      this.rate = requirePositive(options.playbackRate ?? 1, 'playbackRate')
      const scale = requirePositive(options.effectScale ?? 1, 'effectScale')
      requirePositive(manifest.durationMs / this.rate, 'effectiveDurationMs')
      const context = options.context
      const parent = context.roots[options.root ?? 'topRoot']
      if (!isValid(parent, true) || !parent.activeInHierarchy) { this.handle.cancel('unavailable'); return this.handle }
      const selected = selectAuthoredLayers(manifest.layers, context.quality)
      this.lease = new AuthoredEffectAssetLease(manifest.effectId, selected, options.assets)
      this.pool = context.nodePool
      ensurePool(this.pool)
      this.root = createResponsiveEffectRoot(parent, `Authored-${manifest.effectId}`, {
        layer: options.rootLayer ?? EFFECT_LAYERS.SUBJECT,
        fallbackWidth: manifest.designWidth, fallbackHeight: manifest.designHeight,
      })
      this.root.layer = parent.layer
      const parentTransform = parent.getComponent(UITransform)
      if (parentTransform) this.root.setPosition(
        parentTransform.width * (0.5 - parentTransform.anchorX),
        parentTransform.height * (0.5 - parentTransform.anchorY), 0,
      )
      const rootTransform = this.root.getComponent(UITransform)!
      const fit = Math.min(rootTransform.width / manifest.designWidth, rootTransform.height / manifest.designHeight)
      const content = new Node('AuthoredContent')
      content.layer = parent.layer
      content.parent = this.root
      content.setScale(requirePositive(fit * scale, 'responsiveScale'), fit * scale, 1)
      if (manifest.coordinateSpace === 'impact-local') {
        // World -> unscaled root exactly once. Layer offsets already use x-right/y-up.
        if (context.targetWorldPosition) content.setPosition(rootTransform.convertToNodeSpaceAR(context.targetWorldPosition))
      } else {
        const adapter = new LegacyCoordinateAdapter({ width: manifest.designWidth, height: manifest.designHeight, origin: 'top-left', fit: 'contain' })
        const origin = adapter.mapPoint({ x: 0, y: 0 }, { width: manifest.designWidth, height: manifest.designHeight })
        this.offsetX = origin.x
        this.offsetY = origin.y
        this.directionY = -1
      }
      for (const layer of selected) {
        // Null layers are sampled metadata. Parenting is flattened by the builder.
        if (layer.kind === 'null') continue
        const node = this.pool.acquire(SPRITE_POOL_KEY)
        this.acquired.push(node) // tracked before configuration can throw
        node.name = layer.id
        node.layer = parent.layer
        node.parent = content
        const sprite = node.getComponent(Sprite)!
        sprite.customMaterial = this.lease.blendMaterial(layer.blendMode)
        sprite.sizeMode = Sprite.SizeMode.CUSTOM
        const sequence = layer.kind === 'sequence' ? new AuthoredSpriteSequencePlayer(sprite, this.lease.sequence(layer.sequenceId)) : null
        if (layer.kind === 'sprite') sprite.spriteFrame = this.lease.sprite(layer.assetId)
        const transform = node.getComponent(UITransform)!
        transform.setContentSize(layer.contentSize[0], layer.contentSize[1])
        transform.setAnchorPoint(layer.anchor[0], layer.anchor[1])
        // Use project semantic ordering, then apply unrestricted manifest painter order.
        setEffectLayer(node, EFFECT_LAYERS.SUBJECT)
        node.setSiblingIndex(this.layers.length)
        sprite.enabled = true
        this.layers.push({ layer, node, opacity: node.getComponent(UIOpacity)!, sequence, sample: createAuthoredSampleState(), applied: createAuthoredSampleState() })
      }
      this.events = manifest.events.map((event, index) => ({ event, index }))
        .sort((a, b) => a.event.frame - b.event.frame || a.index - b.index).map(item => item.event)
      this.onEvent = options.onEvent
      this.clock = this.root.addComponent(AuthoredEffectClock)
      this.clock.playback = this
      this.advance(0)
    } catch (error) {
      this.reportError(error)
      this.handle.cancel(error instanceof AuthoredAssetUnavailableError ? 'unavailable' : 'failed')
    }
    return this.handle
  }

  public advance (deltaMs: number): void {
    if (!this.handle.isActive || !this.manifest) return
    if (!isValid(this.root, true)) { this.handle.cancel('destroyed'); return }
    try {
      if (!Number.isFinite(deltaMs) || deltaMs < 0) throw new Error(`[${this.effectId} / clock] deltaMs must be finite and nonnegative`)
      const manifest = this.manifest
      // Cap the clock at the finite effective duration; late ticks cannot overflow or replay events.
      this.elapsedMs = Math.min(manifest.durationMs / this.rate, this.elapsedMs + deltaMs)
      const sourceMs = Math.min(manifest.durationMs, applyPlaybackRate(this.elapsedMs, this.rate))
      for (const bound of this.layers) {
        if (!isValid(bound.node, true)) { this.handle.cancel('destroyed'); return }
        const sample = sampleAuthoredLayer(bound.layer, sourceMs, manifest.fps, bound.sample)
        const previous = bound.applied
        const firstVisible = sample.visible && !previous.visible
        if (previous.visible !== sample.visible) bound.node.active = sample.visible
        previous.visible = sample.visible
        if (!sample.visible) continue
        // Avoid dirtying Cocos transforms/opacity when authored values have not changed.
        if (firstVisible || previous.x !== sample.x || previous.y !== sample.y) bound.node.setPosition(sample.x + this.offsetX, sample.y * this.directionY + this.offsetY, 0)
        if (firstVisible || previous.scaleX !== sample.scaleX || previous.scaleY !== sample.scaleY) bound.node.setScale(sample.scaleX, sample.scaleY, 1)
        if (firstVisible || previous.rotationDeg !== sample.rotationDeg) bound.node.setRotationFromEuler(0, 0, sample.rotationDeg)
        if (firstVisible || previous.opacity !== sample.opacity) bound.opacity.opacity = sample.opacity
        previous.x = sample.x; previous.y = sample.y
        previous.scaleX = sample.scaleX; previous.scaleY = sample.scaleY
        previous.rotationDeg = sample.rotationDeg; previous.opacity = sample.opacity
        bound.sequence?.setSourceFrame(sample.sourceFrame)
      }
      while (this.handle.isActive && this.nextEvent < this.events.length && frameToMs(this.events[this.nextEvent].frame, manifest.fps) <= sourceMs + 1e-7) {
        const event = this.events[this.nextEvent++] // consume before a reentrant callback
        this.onEvent?.(event.name)
      }
      if (this.handle.isActive && sourceMs >= manifest.durationMs - 1e-7) this.handle.complete()
    } catch (error) {
      this.reportError(error)
      this.handle.cancel('failed')
    }
  }

  private reportError (error: unknown): void {
    if (!this.report) { console.error(`[authored:${this.effectId}]`, error); return }
    try { this.report(this.effectId, error) } catch (reportError) { console.error(`[authored:${this.effectId}] error reporter failed`, reportError, error) }
  }

  private cleanup (): void {
    // Detach before deactivation/destruction can call component lifecycle methods again.
    if (this.clock) this.clock.playback = null
    this.clock = null
    this.onEvent = undefined
    this.events = []
    const safely = (work: () => void): void => { try { work() } catch (error) { this.reportError(error) } }
    if (this.root?.isValid) safely(() => stopTree(this.root!))
    for (const bound of this.layers) safely(() => bound.sequence?.cancel())
    this.layers.length = 0
    for (const node of this.acquired) {
      safely(() => {
        if (node.isValid) { node.active = false; const sprite = node.getComponent(Sprite); if (sprite) sprite.spriteFrame = null }
        if (!this.pool?.release(node) && isValid(node, true)) node.destroy()
      })
    }
    this.acquired.length = 0
    if (this.root) {
      const root = this.root
      this.root = null
      safely(() => { if (root.isValid) { root.active = false; root.removeFromParent(); if (isValid(root, true)) root.destroy() } })
    }
    this.lease?.release().forEach(error => this.reportError(error))
    this.lease = null
    this.pool = null
    this.manifest = null
    this.report = undefined
  }
}

/** Synchronous entry point using only prepared assets; returns the existing project handle. */
export function playAuthoredEffect (options: AuthoredEffectRuntimeOptions): EffectHandle {
  if (options.context.quality === 'off') return EffectHandle.completed('quality-off')
  return new AuthoredPlayback().start(options)
}
