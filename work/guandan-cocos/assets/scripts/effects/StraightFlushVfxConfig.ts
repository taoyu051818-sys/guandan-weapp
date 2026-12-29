import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
import { requirePositive } from './authored/AuthoredEffectSampler'

export const STRAIGHT_FLUSH_VFX = Object.freeze({ effectKey: 'straight-flush-v2', manifestAssetId: 'straight-flush-v2.manifest', frameMapAssetId: 'straight-flush-v2.frame-map', playbackRate: 1, effectScale: 1 })
export type StraightFlushAdvanced = Readonly<{ lotusScaleMultiplier?: number, blastScaleMultiplier?: number, secondaryBlastScaleMultiplier?: number, trailOpacityMultiplier?: number, smokeOpacityMultiplier?: number, moteOpacityMultiplier?: number }>
export type StraightFlushVfxOptions = Readonly<{ playbackRate?: number, effectScale?: number, advanced?: StraightFlushAdvanced }>
export const validateStraightFlushAdvanced = (options: StraightFlushVfxOptions): void => {
  for (const key of ['lotusScaleMultiplier', 'blastScaleMultiplier', 'secondaryBlastScaleMultiplier'] as const) requirePositive(options.advanced?.[key] ?? 1, key)
  for (const key of ['trailOpacityMultiplier', 'smokeOpacityMultiplier', 'moteOpacityMultiplier'] as const) {
    const value = options.advanced?.[key] ?? 1
    if (!Number.isFinite(value) || value < 0) throw new Error(`${key} must be finite and nonnegative`)
  }
}
/** V33's 150% secondary size is already sampled. All extra controls default to 1. */
export const configureStraightFlushManifest = (manifest: AuthoredEffectManifest, options: StraightFlushVfxOptions): AuthoredEffectManifest => {
  validateStraightFlushAdvanced(options)
  const a = options.advanced
  if (!a || Object.values(a).every(value => value === undefined || value === 1)) return manifest
  return { ...manifest, layers: manifest.layers.map(layer => {
    const lotus = layer.id.startsWith('LOTUS_'), main = layer.id.startsWith('MAIN_BLAST_'), secondary = layer.id === 'SECONDARY_BLAST' || layer.id === 'PINK_TRAIL'
    const scale = (lotus ? a.lotusScaleMultiplier : main ? a.blastScaleMultiplier : secondary ? a.secondaryBlastScaleMultiplier : 1) ?? 1
    const opacity = (layer.id === 'PINK_TRAIL' ? a.trailOpacityMultiplier : /^(MOTE_|STAR_|PHOTON_|NEAR_DUST)/.test(layer.id) ? a.moteOpacityMultiplier : 1) ?? 1
    // Smoke paths are disabled in the approved AEP; the documented smoke control is intentionally inert.
    return { ...layer, samples: layer.samples.map(sample => ({ ...sample, scale: [sample.scale[0] * scale, sample.scale[1] * scale] as const, opacity: Math.min(255, sample.opacity * opacity) })) }
  }) }
}
