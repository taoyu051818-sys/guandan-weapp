import type { Sprite, SpriteFrame } from 'cc'
import type { AuthoredEffectLayer } from './AuthoredEffectTypes'
import { applyPlaybackRate, createAuthoredSampleState, safeSourceFrame, sampleAuthoredLayer } from './AuthoredEffectSampler'

/** No timer and no asset ownership. The root clock drives this cancellable binding. */
export class AuthoredSpriteSequencePlayer {
  private sprite: Sprite | null
  private frames: readonly SpriteFrame[]
  private lastFrame: SpriteFrame | null = null
  private readonly sample = createAuthoredSampleState()

  public constructor (sprite: Sprite, frames: readonly SpriteFrame[]) {
    this.sprite = sprite
    this.frames = frames
  }

  /** Used by Runtime after sampling all properties once, so playbackRate is applied once. */
  public setSourceFrame (sourceFrame: number): boolean {
    if (!this.sprite) return false
    const index = safeSourceFrame(sourceFrame, this.frames.length)
    if (index < 0) return false
    const frame = this.frames[index]
    if (frame !== this.lastFrame) { this.sprite.spriteFrame = frame; this.lastFrame = frame }
    return true
  }

  /** Standalone convenience: elapsed wall milliseconds + the same nonlinear sample track. */
  public update (elapsedMs: number, layer: AuthoredEffectLayer, fps: number, playbackRate = 1): boolean {
    if (!this.sprite || layer.kind !== 'sequence') return false
    sampleAuthoredLayer(layer, applyPlaybackRate(elapsedMs, playbackRate), fps, this.sample)
    return this.sample.visible && this.setSourceFrame(this.sample.sourceFrame)
  }

  public cancel (): void {
    if (this.sprite) this.sprite.spriteFrame = null
    this.sprite = null
    this.frames = []
    this.lastFrame = null
  }
}
