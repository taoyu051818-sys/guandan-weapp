import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'

export const FOUR_BOMB_VFX = Object.freeze({
  effectKey: 'four-bomb-v2',
  manifestAssetId: 'four-bomb-v2.manifest',
  frameMapAssetId: 'four-bomb-v2.frame-map',
  playbackRate: 1,
  effectScale: 1,
  feedback: Object.freeze({ sound: 'bomb' as const, shake: 'light' as const, cardReaction: 'light' as const }),
})

export type FourBombVfxOptions = Readonly<{
  playbackRate?: number
  effectScale?: number
  advanced?: Readonly<{
    explosionScaleMultiplier?: number
    smokeOpacityMultiplier?: number
    moteOpacityMultiplier?: number
  }>
}>

/** A private immutable-data adaptation; clocks and sampling remain in the shared runtime. */
export function configureFourBombManifest (manifest: AuthoredEffectManifest, options: FourBombVfxOptions): AuthoredEffectManifest {
  const explosion = options.advanced?.explosionScaleMultiplier ?? 1
  const smoke = options.advanced?.smokeOpacityMultiplier ?? 1
  const mote = options.advanced?.moteOpacityMultiplier ?? 1
  if (!Number.isFinite(explosion) || explosion <= 0) throw new Error('explosionScaleMultiplier must be finite and positive')
  if (![smoke, mote].every(n => Number.isFinite(n) && n >= 0)) throw new Error('opacity multipliers must be finite and nonnegative')
  if (explosion === 1 && smoke === 1 && mote === 1) return manifest
  return {
    ...manifest,
    layers: manifest.layers.map(layer => ({
      ...layer,
      samples: layer.samples.map(sample => ({
        ...sample,
        scale: layer.id === 'MAIN_EXPLOSION_HD' ? [sample.scale[0] * explosion, sample.scale[1] * explosion] as const : sample.scale,
        opacity: Math.min(255, sample.opacity * (layer.id.startsWith('SMOKE_') ? smoke : layer.id.startsWith('LIGHT_MOTE_') ? mote : 1)),
      })),
    })),
  }
}
