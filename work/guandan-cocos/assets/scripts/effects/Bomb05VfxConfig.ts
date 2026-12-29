import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
export const BOMB05_VFX = Object.freeze({
  effectKey: 'five-bomb-v7', recipeAssetId: 'five-bomb-v7.recipe',
  frameMapAssetId: 'five-bomb-v7.frame-map', playbackRate: 1, effectScale: 1,
  feedback: Object.freeze({ sound: 'bomb' as const, shake: 'light' as const, cardReaction: 'light' as const }),
})
export type Bomb05VfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>
export function configureBomb05Manifest(manifest: AuthoredEffectManifest, _options: Bomb05VfxOptions): AuthoredEffectManifest { return manifest }
