import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
import { requirePositive } from './authored/AuthoredEffectSampler'

/** Main controls. Defaults reproduce the approved 30fps / 30-frame master. */
export const STRAIGHT_VFX = Object.freeze({
  effectKey: 'straight-v2',
  manifestAssetId: 'straight-v2.manifest',
  frameMapAssetId: 'straight-v2.frame-map',
  playbackRate: 1,
  effectScale: 1,
})
export type StraightVfxOptions = Readonly<{
  playbackRate?: number
  effectScale?: number
  advanced?: Readonly<{ chickScaleMultiplier?: number, titleScaleMultiplier?: number }>
}>

/** Scale chick parts around the actual sampled body pivot, preserving their relative assembly. */
export const configureStraightManifest = (manifest: AuthoredEffectManifest, options: StraightVfxOptions): AuthoredEffectManifest => {
  const chick = requirePositive(options.advanced?.chickScaleMultiplier ?? 1, 'chickScaleMultiplier')
  const title = requirePositive(options.advanced?.titleScaleMultiplier ?? 1, 'titleScaleMultiplier')
  if (chick === 1 && title === 1) return manifest
  const body = manifest.layers.find(layer => layer.id === 'CHICK_BODY')
  if (!body) throw new Error('Missing authored chick body pivot')
  return { ...manifest, layers: manifest.layers.map(layer => {
    const isChick = layer.id.startsWith('CHICK_'), multiplier = isChick ? chick : layer.id === 'TITLE_STRAIGHT' ? title : 1
    if (multiplier === 1) return layer
    return { ...layer, samples: layer.samples.map((sample, index) => {
      const pivot = body.samples[index + layer.startFrame - body.startFrame]
      if (isChick && !pivot) throw new Error('Missing sampled chick pivot')
      return { ...sample,
        position: isChick ? [pivot.position[0] + (sample.position[0] - pivot.position[0]) * multiplier, pivot.position[1] + (sample.position[1] - pivot.position[1]) * multiplier] as const : sample.position,
        scale: [sample.scale[0] * multiplier, sample.scale[1] * multiplier] as const,
      }
    }) }
  }) }
}
