import type { EffectQuality } from './EffectTypes'

export type BombEffectKey = 'bomb-small' | 'bomb-medium' | 'bomb-large'

export type BombEffectRecipe = Readonly<{
  key: BombEffectKey
  ringCount: number
  sparkCount: number
  flameCount: number
  smokeCount: number
  flashAlpha: number
  scale: number
  durationMs: number
}>


const BOMB_RECIPES: Readonly<Record<BombEffectKey, BombEffectRecipe>> = Object.freeze({
  'bomb-small': Object.freeze({ key: 'bomb-small', ringCount: 1, sparkCount: 7, flameCount: 3, smokeCount: 1, flashAlpha: 80, scale: 0.92, durationMs: 520 }),
  'bomb-medium': Object.freeze({ key: 'bomb-medium', ringCount: 2, sparkCount: 11, flameCount: 5, smokeCount: 2, flashAlpha: 108, scale: 1.12, durationMs: 620 }),
  'bomb-large': Object.freeze({ key: 'bomb-large', ringCount: 3, sparkCount: 17, flameCount: 7, smokeCount: 3, flashAlpha: 138, scale: 1.34, durationMs: 760 }),
})


/** Pure art-direction data, kept outside Cocos nodes so it can be regression tested. */
export const resolveBombRecipe = (key: BombEffectKey, quality: EffectQuality): BombEffectRecipe | null => {
  if (quality === 'off') return null
  const source = BOMB_RECIPES[key]
  if (quality === 'full') return source
  return Object.freeze({
    ...source,
    ringCount: 1,
    sparkCount: Math.min(4, source.sparkCount),
    flameCount: 0,
    smokeCount: 0,
    flashAlpha: 0,
    scale: Math.min(0.9, source.scale),
    durationMs: Math.min(360, source.durationMs),
  })
}


export const isBombEffectKey = (key: string): key is BombEffectKey => key === 'bomb-small' || key === 'bomb-medium' || key === 'bomb-large'
