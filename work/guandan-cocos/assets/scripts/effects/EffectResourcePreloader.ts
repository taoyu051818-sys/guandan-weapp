import { APPROVED_PLAY_EFFECT_KEYS } from './AuthoredEffectPolicy'
import { preloadAllClassicCardFrames } from '../ui/ClassicCardFrameStore'

/** Warms the existing renderer caches before a hand starts; never owns playback or nodes. */
export class EffectResourcePreloader {
  private readonly ready = new Set<string>()
  private pending: Promise<boolean> | null = null
  private disposed = false
  public constructor (
    private readonly prepareKey: (key: string) => Promise<boolean>,
    private readonly prepareCards: () => Promise<boolean> = preloadAllClassicCardFrames,
  ) {}

  public prepare (): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    if (this.pending) return this.pending
    const keys = ['cards', ...APPROVED_PLAY_EFFECT_KEYS].filter(key => !this.ready.has(key))
    let cursor = 0
    const worker = async (): Promise<void> => {
      while (!this.disposed && cursor < keys.length) {
        const key = keys[cursor++]
        try {
          const ready = await (key === 'cards' ? this.prepareCards() : this.prepareKey(key))
          if (ready && !this.disposed) this.ready.add(key)
        } catch (error) { if (!this.disposed) console.warn(`[effects] preload failed: ${key}`, error) }
      }
    }
    // Limit simultaneous decoding; shared caches deduplicate subsequent preparation.
    const request = Promise.all([worker(), worker()]).then(() => !this.disposed && ['cards', ...APPROVED_PLAY_EFFECT_KEYS].every(key => this.ready.has(key)))
    this.pending = request
    void request.finally(() => { if (this.pending === request) this.pending = null })
    return request
  }

  public dispose (): void { this.disposed = true; this.ready.clear() }
}
