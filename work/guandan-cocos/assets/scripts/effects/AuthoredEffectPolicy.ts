import { COMMERCIAL_BOMB_EFFECT_KEYS, isCommercialBombEffectKey } from './ArchivedPlayVisuals'

// One approved key per semantic pattern. Retired keys are never fallback routes.
export const PROGRAM_PLAY_EFFECT_KEYS = Object.freeze(['seven-bomb-v3-b75', 'five-bomb-v7', 'six-bomb-fireball-v1', 'four-bomb-v2', 'triple-with-pair-v2', 'straight-v2', 'straight-flush-v2', 'plate-v2', 'tube-v2'] as const)
export const APPROVED_PLAY_EFFECT_KEYS = Object.freeze([...COMMERCIAL_BOMB_EFFECT_KEYS, ...PROGRAM_PLAY_EFFECT_KEYS])
export const TAP_SEQUENCE_ORDER = Object.freeze(['tap_01_spade', 'tap_02_heart', 'tap_03_club', 'tap_04_diamond', 'tap_05_fa', 'tap_06_fu', 'tap_07_ji', 'tap_08_cai'])
export type AuthoredEffectGroup = 'tap' | 'shop'

export const isProgramPlayEffectKey = (key: string): boolean => PROGRAM_PLAY_EFFECT_KEYS.some(value => value === key)
export const isApprovedPlayEffectKey = (key: string): boolean => isCommercialBombEffectKey(key) || isProgramPlayEffectKey(key)

/** Includes blank timeline slots and gives the last frame its full 1/fps duration. */
export function sequenceFrameAt (elapsed: number, fps: number, count: number): number | null {
  if (!Number.isFinite(elapsed) || elapsed < 0 || fps <= 0 || count <= 0) return null
  const index = Math.floor((elapsed + 1e-9) * fps)
  return index < count ? index : null
}
