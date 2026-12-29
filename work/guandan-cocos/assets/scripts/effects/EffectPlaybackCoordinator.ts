import { PlayType, type PlayAction } from '../core/generated'
import type { CardFlightController } from './CardFlightController'
import { EffectHandle, type EffectCancelReason } from './EffectHandle'
import { isBombEffectKey } from './EffectRecipes'
import type { EffectRenderContext } from './EffectRenderContext'
import type { EffectProfile, EffectQuality, PlayEffectEvent } from './EffectTypes'
export type EffectPlaybackCoordinatorDependencies = Readonly<{
  isAvailable: () => boolean
  getFlight: () => CardFlightController | null
  withQuality: <T>(quality: EffectQuality, work: () => T) => T
  preparePlayback?: () => Promise<void>
  prepareFlight: (event: PlayEffectEvent) => Promise<boolean>
  preparePlayImpact: (profile: EffectProfile, event: PlayEffectEvent, wildcardUsed: boolean) => Promise<boolean>
  renderPlayImpact: (profile: EffectProfile, event: PlayEffectEvent, wildcardUsed: boolean) => EffectHandle
  prepareContext: (context: EffectRenderContext) => Promise<boolean>
  renderContext: (context: EffectRenderContext) => EffectHandle
  playSound: (sound: NonNullable<EffectProfile['sound']>) => void
  playActionVoice: (action: PlayAction) => void
  vibrate: (kind: EffectProfile['haptic']) => void
  reportError: (message: string, error: unknown) => void
}>
/** One owner, independent lifetimes: normal triggers never wait for another effect. */
export class EffectPlaybackCoordinator {
  private generation = 0
  private readonly pendingPlayHandles = new Set<EffectHandle>()
  private readonly pendingVisibleHandles = new Set<EffectHandle>()
  private readonly pendingPreparedHandles = new Set<EffectHandle>()
  public constructor (private readonly dependencies: EffectPlaybackCoordinatorDependencies) {}

  public waitForPresentation (completion: Promise<void>, finish?: () => void): EffectHandle {
    return this.trackVisibleEffect(() => {
      const handle = new EffectHandle(() => { try { finish?.() } catch { /* best-effort authored UI cleanup */ } })
      void completion.then(
        () => { if (handle.isActive) handle.complete() },
        error => { this.dependencies.reportError('[effects] presentation barrier failed', error); if (handle.isActive) handle.cancel('failed') },
      )
      return handle
    })
  }

  public play (event: PlayEffectEvent, effectQuality: EffectQuality, profile: EffectProfile): EffectHandle {
    const rendererOwnsBombFlight = isBombEffectKey(profile.key)
    const rendererOwnsImpactFeedback = rendererOwnsBombFlight || profile.key === 'four-bomb-v2' || profile.key === 'five-bomb-v7' || profile.key === 'plate-v2'
    let impactStarted = false
    const wildcardUsed = Boolean(event.action.resolution?.wildcardUsages?.length)
    const generation = this.generation
    let presentationStarted = false
    let presentationFinished = false
    let flightHandle: EffectHandle | null = null
    let impactHandle: EffectHandle | null = null
    const beginPresentation = (): void => {
      if (presentationStarted) return
      presentationStarted = true
      try { event.onFlightStart?.() } catch { /* stale presentation tickets are harmless */ }
    }
    const finishPresentation = (): void => {
      if (presentationFinished) return
      presentationFinished = true
      try { event.onFlightFinish?.() } catch { /* presentation callbacks cannot own effect lifetime */ }
    }
    const playEvent: PlayEffectEvent = { ...event, onFlightFinish: finishPresentation }
    const handle = new EffectHandle(reason => {
      if (flightHandle?.isActive) { if (reason === 'completed') flightHandle.complete(); else flightHandle.cancel(reason) }
      if (impactHandle?.isActive) { if (reason === 'completed') impactHandle.complete(); else impactHandle.cancel(reason) }
      if (reason !== 'recovery' && reason !== 'destroyed') {
        beginPresentation()
        finishPresentation()
      }
    })
    this.pendingPlayHandles.add(handle)
    handle.onFinish(() => {
      this.pendingPlayHandles.delete(handle)
    })
    // Prepare this instance without blocking other triggered actions.
    const impactReady = effectQuality === 'off' || event.action.type === PlayType.Pass ? Promise.resolve(false)
      : Promise.resolve().then(() => handle.isActive && this.dependencies.isAvailable() && generation === this.generation && this.dependencies.withQuality(effectQuality, () => this.dependencies.preparePlayImpact(profile, playEvent, wildcardUsed)))
        .catch(error => { this.dependencies.reportError(`[effects] impact preparation failed: ${profile.key}`, error); return false })
    const settleImpact = (): void => {
      if (!handle.isActive) return
      if (!impactHandle || flightHandle?.isActive) return
      impactHandle.onFinish(reason => { if (reason === 'completed') handle.complete(); else handle.cancel(reason) })
    }
    const renderImpact = (): void => {
      if (!handle.isActive || !this.dependencies.isAvailable() || generation !== this.generation || impactStarted) return
      impactStarted = true
      // The coordinator alone releases real cards when flight arrives.
      finishPresentation()
      void impactReady.then(ready => {
        if (!handle.isActive || !this.dependencies.isAvailable() || generation !== this.generation) return
        try {
          if (!ready) {
            if (profile.sound) this.dependencies.playSound(profile.sound)
            this.dependencies.vibrate(profile.haptic)
            impactHandle = EffectHandle.completed('unavailable')
            settleImpact(); return
          }
          this.dependencies.withQuality(effectQuality, () => {
            if (!rendererOwnsImpactFeedback && profile.sound) this.dependencies.playSound(profile.sound)
            if (!rendererOwnsImpactFeedback) this.dependencies.vibrate(profile.haptic)
            impactHandle = this.dependencies.renderPlayImpact(profile, playEvent, wildcardUsed)
            if ((profile.key === 'four-bomb-v2' || profile.key === 'five-bomb-v7') && impactHandle.finishReason === 'unavailable') {
              if (profile.sound) this.dependencies.playSound(profile.sound)
              this.dependencies.vibrate(profile.haptic)
            }
          })
        } catch (error) {
          this.dependencies.reportError(`[effects] impact render failed: ${profile.key}`, error)
          impactHandle = EffectHandle.completed('failed')
        }
        settleImpact()
      })
    }
    // Each trigger runs independently through its full flight and authored impact.
    const start = async (): Promise<void> => {
      if (!handle.isActive) return
      if (!this.dependencies.isAvailable() || generation !== this.generation) { handle.cancel('unavailable'); return }
      if (effectQuality === 'off' || event.action.type === PlayType.Pass) {
        beginPresentation()
        try { this.dependencies.playActionVoice(event.action) } catch (error) { this.dependencies.reportError('[effects] action voice failed', error) }
        try {
          const sound = event.action.type === PlayType.Pass ? 'pass' : profile.sound
          if (sound) this.dependencies.playSound(sound)
        } catch (error) { this.dependencies.reportError('[effects] semantic audio failed', error) }
        handle.complete()
        return
      }
      const cardFramesReady = await Promise.race([
        Promise.all([impactReady, rendererOwnsBombFlight ? Promise.resolve(true) : this.dependencies.prepareFlight(playEvent)]).then(async results => { await this.dependencies.preparePlayback?.(); return results[1] }),
        handle.finished.then(() => false),
      ])
      if (!handle.isActive) return
      if (!this.dependencies.isAvailable() || generation !== this.generation) { handle.cancel('unavailable'); return }
      beginPresentation()
      try { this.dependencies.playActionVoice(event.action) } catch (error) { this.dependencies.reportError('[effects] action voice failed', error) }
      if (!rendererOwnsBombFlight) {
        const flight = this.dependencies.getFlight()
        if (!cardFramesReady || !flight) {
          try {
            if (profile.sound) this.dependencies.playSound(profile.sound)
          } catch (error) { this.dependencies.reportError('[effects] fallback semantic audio failed', error) }
          handle.complete()
          return
        }
        flightHandle = flight.play(
          event.action.cards,
          event.sourcePositions,
          event.targetWorldPosition,
          profile.flightMs,
          renderImpact,
          (card, cardIndex) => playEvent.onCardArrive?.(card, cardIndex),
        )
        const flightReason = await flightHandle.finished
        if (!handle.isActive) return
        if (flightReason !== 'completed') { handle.cancel(flightReason); return }
        if (!impactStarted) renderImpact()
        settleImpact()
        await handle.finished
        return
      }
      impactHandle = this.dependencies.withQuality(effectQuality, () => this.dependencies.renderPlayImpact(profile, playEvent, wildcardUsed))
      const bombReason = impactHandle.isActive ? await impactHandle.finished : impactHandle.finishReason ?? 'unavailable'
      if (!handle.isActive) return
      bombReason === 'completed' ? handle.complete() : handle.cancel(bombReason)
    }
    void start().catch(error => {
      this.dependencies.reportError(`[effects] impact preparation failed: ${profile.key}`, error)
      if (handle.isActive) handle.cancel('failed')
    })
    return handle
  }
  public renderPreparedContext (context: EffectRenderContext): EffectHandle {
    const generation = this.generation
    let child: EffectHandle | null = null
    const handle = new EffectHandle(reason => {
      if (!child?.isActive) return
      reason === 'completed' ? child.complete() : child.cancel(reason)
    })
    this.pendingPreparedHandles.add(handle)
    handle.onFinish(() => this.pendingPreparedHandles.delete(handle))
    void this.dependencies.prepareContext(context).then(ready => {
      if (!handle.isActive) return
      if (!ready || !this.dependencies.isAvailable() || generation !== this.generation) { handle.cancel('unavailable'); return }
      child = this.dependencies.renderContext(context)
      child.onFinish(reason => {
        if (!handle.isActive) return
        reason === 'completed' ? handle.complete() : handle.cancel(reason)
      })
    }).catch(error => {
      context.services?.reportError?.(context.profile.key, error)
      if (handle.isActive) handle.cancel('failed')
    })
    return handle
  }
  public get hasPending (): boolean { return this.pendingPlayHandles.size > 0 || this.pendingVisibleHandles.size > 0 }
  public whenIdle (): Promise<void> { return Promise.all([...Array.from(this.pendingPlayHandles), ...Array.from(this.pendingVisibleHandles)].map(handle => handle.finished)).then(() => {}) }
  public cancelAll (reason: EffectCancelReason): void {
    this.generation += 1
    this.cancelHandles(this.pendingPlayHandles, reason)
    this.cancelHandles(this.pendingVisibleHandles, reason)
    this.cancelHandles(this.pendingPreparedHandles, reason)
  }

  private trackVisibleEffect (startEffect: () => EffectHandle): EffectHandle {
    const generation = this.generation
    let child: EffectHandle | null = null
    const handle = new EffectHandle(reason => {
      if (!child?.isActive) return
      reason === 'completed' ? child.complete() : child.cancel(reason)
    })
    this.pendingVisibleHandles.add(handle)
    handle.onFinish(() => this.pendingVisibleHandles.delete(handle))
    const start = async (): Promise<void> => {
      if (!handle.isActive) return
      if (!this.dependencies.isAvailable() || generation !== this.generation) { handle.cancel('unavailable'); return }
      try {
        child = startEffect()
        const reason = child.isActive ? await child.finished : child.finishReason ?? 'unavailable'
        if (!handle.isActive) return
        reason === 'completed' ? handle.complete() : handle.cancel(reason)
      } catch (error) {
        this.dependencies.reportError('[effects] visible presentation failed', error)
        if (handle.isActive) handle.cancel('failed')
      }
    }
    void start().catch(error => {
      this.dependencies.reportError('[effects] visible presentation failed', error)
      if (handle.isActive) handle.cancel('failed')
    })
    return handle
  }
  private cancelHandles (handles: Set<EffectHandle>, reason: EffectCancelReason): void {
    const pending = Array.from(handles)
    handles.clear()
    pending.forEach(handle => handle.cancel(reason))
  }
}
