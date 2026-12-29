import type { EffectQuality } from './EffectTypes'

export type BombEffectKey = 'bomb-large'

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
  'bomb-large': Object.freeze({ key: 'bomb-large', ringCount: 3, sparkCount: 17, flameCount: 7, smokeCount: 3, flashAlpha: 138, scale: 1.34, durationMs: 760 }),
})


/** Pure art-direction data, kept outside Cocos nodes so it can be regression tested. */
export const resolveBombRecipe = (key: BombEffectKey, quality: EffectQuality): BombEffectRecipe | null => {
  if (quality === 'off') return null
  const source = BOMB_RECIPES[key]
  if (!source) return null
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


export const isBombEffectKey = (key: string): key is BombEffectKey => key === 'bomb-large'
