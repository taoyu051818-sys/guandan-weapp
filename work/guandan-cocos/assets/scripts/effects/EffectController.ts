import { _decorator, Game, game, Component, Node, SpriteFrame, Texture2D, Vec3, tween } from 'cc'
import type { PlayAction, PlayerId } from '../core/generated'
import type { AudioEvent } from '../audio/AudioProfiles'
import { loadGameAsset } from '../services/GameAssetLoader'
import { BombEffectRenderer } from './BombEffectRenderer'
import { FourBombEffectRenderer } from './FourBombEffectRenderer'
import { TripleWithPairEffectRenderer } from './TripleWithPairEffectRenderer'
import { StraightEffectRenderer } from './StraightEffectRenderer'
import { StraightFlushEffectRenderer } from './StraightFlushEffectRenderer'
import { APPROVED_PLAY_EFFECT_KEYS, isApprovedPlayEffectKey } from './AuthoredEffectPolicy'
import { PlateEffectRenderer } from './PlateEffectRenderer'
import { Bomb05EffectRenderer } from './Bomb05EffectRenderer'
import { TubeEffectRenderer } from './TubeEffectRenderer'
import { CardBlastReaction, type CardBlastReactionTarget } from './CardBlastReaction'
import { CardFlightController } from './CardFlightController'
import { EffectAssetCatalog, type EffectAssetEntry } from './EffectAssetCatalog'
import { EffectActionPresentationCoordinator, type PlayEffectPresentation } from './EffectActionPresentationCoordinator'
import { EFFECT_SHAKE } from './EffectDesignSystem'
import { EffectMotionMixer } from './EffectMotionMixer'
import { EffectHandle, type EffectCancelReason } from './EffectHandle'
import { EffectNodePool } from './EffectNodePool'
import { EffectPlaybackCoordinator } from './EffectPlaybackCoordinator'
import { DEFAULT_EFFECT_POLICY, resolveEffectPolicy, type EffectPolicy, type EffectPolicyOverrides } from './EffectPolicy'
import { EffectProfileResolver } from './EffectProfileResolver'
import { isBombEffectKey } from './EffectRecipes'
import type { EffectRenderContext } from './EffectRenderContext'
import { EffectRendererRegistry } from './EffectRendererRegistry'
import { LegacyCoordinateAdapter } from './LegacyCoordinateAdapter'
import { SevenBombEffectRenderer } from './SevenBombEffectRenderer'
import { SixBombFireballEffectRenderer } from './SixBombFireballEffectRenderer'
import { TransientEffectNodePool } from './TransientEffectNodePool'
import type { CardFlightOrigin, EffectProfile, EffectQuality, PlayEffectEvent, ShakeStrength } from './EffectTypes'
import { EffectResourcePreloader } from './EffectResourcePreloader'
import { preloadVfxCardFrames } from './VfxCardSnapshot'

const { ccclass } = _decorator
type SourceProvider = (playerId: PlayerId) => Vec3
type TargetProvider = (playerId: PlayerId, action: PlayAction) => Vec3
type CardBlastTargetProvider = () => readonly CardBlastReactionTarget[]
const EAGER_EFFECT_ASSET_IDS = new Set(['common.impact-ring'])

export type { PlayEffectPresentation } from './EffectActionPresentationCoordinator'

/** One non-blocking scheduler for flights, pattern feedback, sound, haptics and recovery. */
@ccclass('EffectController')
export class EffectController extends Component {
  private tableRoot: Node | null = null
  private flightRoot: Node | null = null
  private topRoot: Node | null = null
  private flight: CardFlightController | null = null
  private readonly pool = new EffectNodePool()
  private readonly resolver = new EffectProfileResolver()
  private readonly assets = new EffectAssetCatalog()
  private readonly renderers = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS)
  private readonly transientPool = new TransientEffectNodePool()
  private readonly legacyCoordinates = new LegacyCoordinateAdapter()
  private readonly cardBlastReaction = new CardBlastReaction()
  private readonly actionPresentation = new EffectActionPresentationCoordinator<Vec3>()
  private readonly playback = new EffectPlaybackCoordinator({
    isAvailable: () => this.node.isValid,
    preparePlayback: async () => { await this.preloadResources(); await this.whenForeground() },
    getFlight: () => this.flight,
    withQuality: <T>(quality: EffectQuality, work: () => T): T => this.withQuality(quality, work),
    prepareFlight: event => preloadVfxCardFrames(event.action.cards),
    preparePlayImpact: (profile, event, wildcardUsed) => this.preparePlayImpact(profile, event, wildcardUsed),
    renderPlayImpact: (profile, event, wildcardUsed) => this.renderPlayImpact(profile, event, wildcardUsed),
    prepareContext: context => this.renderers.prepare(context),
    renderContext: context => this.renderers.render(context),
    playSound: sound => this.soundPlayer?.(sound),
    playActionVoice: action => this.actionVoicePlayer?.(action),
    vibrate: kind => this.vibrate(kind),
    reportError: (message, error) => console.warn(message, error),
  })
  private quality: EffectQuality = 'full'
  private hapticEnabled = true
  private readonly shakeHandles = new Set<EffectHandle>()
  private readonly shakeMixer = new EffectMotionMixer()
  private soundPlayer: ((event: AudioEvent) => void) | null = null
  private actionVoicePlayer: ((action: PlayAction) => void) | null = null
  private frames = new Map<string, SpriteFrame>()
  private frameRequests = new Map<string, Promise<SpriteFrame | null>>()
  private policy: EffectPolicy = DEFAULT_EFFECT_POLICY
  private readonly preloader = new EffectResourcePreloader(key => {
    const context = this.makeRenderContext({ key, level: 2, label: '', durationMs: 0, flightMs: 0, shake: 'none', sound: null, haptic: 'none', dimTable: false, color: [255, 255, 255] })
    return context ? this.withQuality('full', () => this.renderers.prepare({ ...context, quality: 'full' })) : Promise.resolve(false)
  })
  private cardBlastTargets: CardBlastTargetProvider | null = null

  public setup (tableRoot: Node, flightRoot: Node, topRoot: Node, soundPlayer: (event: AudioEvent) => void, actionVoicePlayer: (action: PlayAction) => void, cardBlastTargets?: CardBlastTargetProvider): void {
    this.tableRoot = tableRoot
    this.flightRoot = flightRoot
    this.topRoot = topRoot
    this.flight = new CardFlightController(flightRoot, this.pool)
    this.soundPlayer = soundPlayer
    this.actionVoicePlayer = actionVoicePlayer
    this.cardBlastTargets = cardBlastTargets ?? null
    if (this.renderers.size === 0) {
      const bomb = new BombEffectRenderer()
      const sixBomb = new SixBombFireballEffectRenderer()
      this.renderers.register('bomb-large', bomb)
      this.renderers.register('five-bomb-v7', new Bomb05EffectRenderer({ effectScale: 0.65 }))
      this.renderers.register('six-bomb-fireball-v1', sixBomb)
      this.renderers.register('seven-bomb-v3-b75', new SevenBombEffectRenderer())
      this.renderers.register('plate-v2', new PlateEffectRenderer())
      this.renderers.register('tube-v2', new TubeEffectRenderer())
      this.renderers.register('four-bomb-v2', new FourBombEffectRenderer())
      this.renderers.register('triple-with-pair-v2', new TripleWithPairEffectRenderer())
      this.renderers.register('straight-v2', new StraightEffectRenderer())
      this.renderers.register('straight-flush-v2', new StraightFlushEffectRenderer())
    }
    this.assets.listAllowed().filter(entry => entry.availability === 'bundled' && EAGER_EFFECT_ASSET_IDS.has(entry.id)).forEach(entry => {
      void this.loadSpriteFrame(entry).then(frame => {
        if (frame && this.node.isValid) this.frames.set(entry.id.replace(/^common\./, ''), frame)
      })
    })
  }

  public configure (quality: EffectQuality, hapticEnabled: boolean, policy: EffectPolicyOverrides = {}): void {
    this.quality = quality
    this.hapticEnabled = hapticEnabled
    this.policy = resolveEffectPolicy(policy)
    if (quality !== 'off') void this.preloadResources()
  }

  public captureLocalOrigins (origins: CardFlightOrigin[]): void { this.actionPresentation.captureLocalOrigins(origins) }

  public preloadResources (): Promise<boolean> { return this.preloader.prepare() }
  public get hasPendingEffects (): boolean { return this.playback.hasPending }
  public whenEffectsIdle (): Promise<void> { return this.playback.whenIdle() }

  /** Tracks an already-running UI animation without delaying normal effect triggers. */
  public waitForPresentation (completion: Promise<void>, finish?: () => void): EffectHandle {
    void this.preloadResources()
    return this.playback.waitForPresentation(completion, finish)
  }

  /** Only one newly appended action may play; baselines and sequence gaps land silently. */
  public syncActions (
    actions: PlayAction[],
    humanId: PlayerId,
    source: SourceProvider,
    target: TargetProvider,
    presentation?: PlayEffectPresentation,
  ): void {
    this.actionPresentation.syncActions(
      actions,
      humanId,
      source,
      target,
      presentation,
      () => this.actionPresentation.clearPendingOrigins(),
      request => this.play({ ...request, onCardArrive: card => request.onCardArrive?.(card.id) }),
    )
  }

  public resetForRecovery (actionCount = 0): void {
    this.actionPresentation.resetForRecovery(actionCount)
  }

  private foreground = true
  private readonly foregroundWaiters = new Set<() => void>()
  private whenForeground (): Promise<void> { return this.foreground ? Promise.resolve() : new Promise(resolve => this.foregroundWaiters.add(resolve)) }
  private readonly applicationHide = (): void => { this.foreground = false }
  private readonly applicationShow = (): void => { this.foreground = true; this.foregroundWaiters.forEach(resolve => resolve()); this.foregroundWaiters.clear() }

  protected onEnable (): void {
    this.applicationShow()
    game.on(Game.EVENT_HIDE, this.applicationHide)
    game.on(Game.EVENT_SHOW, this.applicationShow)
  }

  protected onDisable (): void {
    this.foreground = false
    game.off(Game.EVENT_HIDE, this.applicationHide)
    game.off(Game.EVENT_SHOW, this.applicationShow)
    this.cancelAll('destroyed')
  }

  protected onDestroy (): void {
    this.preloader.dispose()
    this.applicationShow()
    this.cancelAll('destroyed')
    this.renderers.clear('destroyed')
    this.transientPool.clear()
    this.assets.clear()
    this.pool.clear()
    this.frameRequests.clear()
  }

  private play (event: PlayEffectEvent): void {
    const profile = this.resolver.resolve(event.action, this.quality)
    const quality = profile.level >= 2 && !this.policy.majorEffectsEnabled ? 'off' : this.quality
    this.playback.play(event, quality, profile)
  }

  private renderPlayImpact (profile: EffectProfile, event: PlayEffectEvent, _wildcardUsed: boolean): EffectHandle {
    if (isBombEffectKey(profile.key)) {
      return this.playRegisteredMajor(profile, event, {
        onImpact: () => {
          event.onFlightFinish?.()
        },
      })
    }
    if (!isApprovedPlayEffectKey(profile.key)) return EffectHandle.completed('unavailable')
    if (this.renderers.resolve(profile.key)) {
      return profile.level >= 2 ? this.playRegisteredMajor(profile, event) : this.renderProfile(profile, event)
    }
    return EffectHandle.completed('unavailable')
  }

  private async preparePlayImpact (profile: EffectProfile, event: PlayEffectEvent, _wildcardUsed: boolean): Promise<boolean> {
    if (!isApprovedPlayEffectKey(profile.key)) return true
    const context = this.makeRenderContext(profile, event)
    await this.preloadResources()
    return context ? this.renderers.prepare(context) : false
  }

  private renderProfile (
    profile: EffectProfile,
    event?: PlayEffectEvent,
    metadata?: Readonly<Record<string, unknown>>,
    sourceWorldPositions?: readonly Vec3[],
    targetWorldPosition?: Vec3,
    prepare = false,
  ): EffectHandle {
    const context = this.makeRenderContext(profile, event, metadata, sourceWorldPositions, targetWorldPosition)
    if (!context) return EffectHandle.completed('unavailable')
    return prepare ? this.playback.renderPreparedContext(context) : this.renderers.render(context)
  }

  private makeRenderContext (
    profile: EffectProfile,
    event?: PlayEffectEvent,
    metadata?: Readonly<Record<string, unknown>>,
    sourceWorldPositions?: readonly Vec3[],
    targetWorldPosition?: Vec3,
  ): EffectRenderContext | null {
    if (!this.tableRoot || !this.flightRoot || !this.topRoot) return null
    const onImpact = metadata?.onImpact
    const quality = this.quality
    return {
      profile,
      quality,
      roots: { tableRoot: this.tableRoot, flightRoot: this.flightRoot, topRoot: this.topRoot },
      assets: this.assets,
      nodePool: this.transientPool,
      legacyCoordinates: this.legacyCoordinates,
      services: {
        loadSpriteFrame: asset => this.loadSpriteFrame(asset),
        playSound: sound => this.soundPlayer?.(sound),
        vibrate: kind => this.vibrate(kind),
        shake: strength => this.withQuality(quality, () => this.playShake(strength)),
        reactTableCards: request => this.withQuality(quality, () => {
          if (quality === 'off') return null
          const targets = this.cardBlastTargets?.() ?? []
          const adjusted = quality === 'reduced' ? { ...request, strength: 'light' as const } : request
          return this.cardBlastReaction.play(targets, adjusted)
        }),
        reportError: (key, error) => console.warn(`[effects] renderer failed: ${key}`, error),
        ...(typeof onImpact === 'function' ? { notifyImpact: onImpact as () => void } : {}),
      },
      ...(event ? { event } : {}),
      ...(sourceWorldPositions ? { sourceWorldPositions } : event ? { sourceWorldPositions: event.sourcePositions } : {}),
      ...(targetWorldPosition ? { targetWorldPosition } : event ? { targetWorldPosition: event.targetWorldPosition } : {}),
      ...(metadata ? { metadata } : {}),
    }
  }

  private playRegisteredMajor (profile: EffectProfile, event?: PlayEffectEvent, metadata?: Readonly<Record<string, unknown>>, prepare = false): EffectHandle {
    return this.renderProfile(profile, event, metadata, undefined, undefined, prepare)
  }

  private withQuality<T> (quality: EffectQuality | undefined, work: () => T): T {
    if (quality === undefined || quality === this.quality) return work()
    const previous = this.quality
    this.quality = quality
    try { return work() } finally { this.quality = previous }
  }

  private loadSpriteFrame (asset: EffectAssetEntry): Promise<SpriteFrame | null> {
    const path = asset.resourcePath
    if (!path) return Promise.resolve(null)
    const shortId = asset.id.replace(/^common\./, '')
    const cached = this.frames.get(asset.id) ?? this.frames.get(shortId)
    if (cached) return Promise.resolve(cached)
    const pending = this.frameRequests.get(asset.id)
    if (pending) return pending
    const request = new Promise<SpriteFrame | null>(resolve => loadGameAsset(path, Texture2D, (error, texture) => {
      if (error || !texture) { resolve(null); return }
      const frame = new SpriteFrame()
      frame.texture = texture
      this.frames.set(asset.id, frame)
      this.frames.set(shortId, frame)
      resolve(frame)
    })).finally(() => this.frameRequests.delete(asset.id))
    this.frameRequests.set(asset.id, request)
    return request
  }

  private playShake (strength: ShakeStrength): EffectHandle | null {
    if (!this.tableRoot || strength === 'none' || this.quality !== 'full') return null
    const shake = EFFECT_SHAKE[strength]
    const amplitude = shake.amplitude
    const segmentSeconds = shake.durationMs / 1000 / Math.max(1, shake.impulses)
    const channel = this.shakeMixer.acquire(this.tableRoot)
    const handle = new EffectHandle(() => channel.release())
    this.shakeHandles.add(handle)
    handle.onFinish(() => this.shakeHandles.delete(handle))
    const options = { onUpdate: channel.update }
    tween(channel.motion)
      .to(segmentSeconds, { position: new Vec3(-amplitude, amplitude * 0.35, 0) }, options)
      .to(segmentSeconds, { position: new Vec3(amplitude * 0.8, -amplitude * 0.25, 0) }, options)
      .to(segmentSeconds, { position: new Vec3(-amplitude * 0.45, 0, 0) }, options)
      .to(segmentSeconds, { position: new Vec3(amplitude * 0.25, 0, 0) }, options)
      .to(segmentSeconds, { position: Vec3.ZERO }, options)
      .call(() => handle.complete())
      .start()
    return handle
  }

  private cancelAll (reason: EffectCancelReason): void {
    this.playback.cancelAll(reason)
    this.renderers.cancelAll(reason)
    Array.from(this.shakeHandles).forEach(handle => handle.cancel(reason))
    this.flight?.cancelAll(reason)
    this.cardBlastReaction.cancel(reason)
    this.transientPool.releaseAll()
    this.actionPresentation.clearPendingOrigins()
  }

  private vibrate (kind: EffectProfile['haptic']): void {
    if (!this.hapticEnabled || kind === 'none') return
    const duration = kind === 'light' ? 12 : kind === 'medium' ? 25 : 45
    try { globalThis.navigator?.vibrate?.(duration) } catch { /* unsupported platform */ }
  }

}
