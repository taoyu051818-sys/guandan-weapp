import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
export const BOMB05_VFX = Object.freeze({
  effectKey: 'five-bomb-v3', manifestAssetId: 'five-bomb-v3.manifest',
  frameMapAssetId: 'five-bomb-v3.frame-map', recipeAssetId: 'five-bomb-v3.recipe',
  particleAssetId: 'five-bomb-v3.procedural-particle', playbackRate: 1, effectScale: 1,
  feedback: Object.freeze({ sound: 'bomb' as const, shake: 'light' as const, cardReaction: 'light' as const }),
})
export type Bomb05VfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>
/** V03 has no hidden per-layer artistic multipliers. Defaults reproduce the approved version. */
export function configureBomb05Manifest(manifest: AuthoredEffectManifest, _options: Bomb05VfxOptions): AuthoredEffectManifest { return manifest }
