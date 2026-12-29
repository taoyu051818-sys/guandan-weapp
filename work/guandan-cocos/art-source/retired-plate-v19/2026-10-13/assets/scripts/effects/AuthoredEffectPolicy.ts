import { PlayType } from '../core/generated'
import { COMMERCIAL_BOMB_EFFECT_KEYS, isCommercialBombEffectKey } from './ArchivedPlayVisuals'
import type { EffectProfile } from './EffectTypes'

// One approved key per semantic pattern. Retired keys are never fallback routes.
export const AUTHORED_PLAY_EFFECT_KEYS = Object.freeze(['authored-plate-v19'] as const)
export const PROGRAM_PLAY_EFFECT_KEYS = Object.freeze(['four-bomb-v2', 'triple-with-pair-v2', 'straight-v2', 'straight-flush-v2'] as const)
export const APPROVED_PLAY_EFFECT_KEYS = Object.freeze([...COMMERCIAL_BOMB_EFFECT_KEYS, ...AUTHORED_PLAY_EFFECT_KEYS, ...PROGRAM_PLAY_EFFECT_KEYS])
export const TAP_SEQUENCE_ORDER = Object.freeze(['tap_01_spade', 'tap_02_heart', 'tap_03_club', 'tap_04_diamond', 'tap_05_fa', 'tap_06_fu', 'tap_07_ji', 'tap_08_cai'])
export type AuthoredEffectGroup = 'plate' | 'tap' | 'shop'
type AuthoredPlayEffectGroup = 'plate'

export const isAuthoredPlayEffectKey = (key: string): boolean => AUTHORED_PLAY_EFFECT_KEYS.some(value => value === key)
export const isProgramPlayEffectKey = (key: string): boolean => PROGRAM_PLAY_EFFECT_KEYS.some(value => value === key)
export const isApprovedPlayEffectKey = (key: string): boolean => isCommercialBombEffectKey(key) || isAuthoredPlayEffectKey(key) || isProgramPlayEffectKey(key)
export const authoredGroupForKey = (key: string): AuthoredPlayEffectGroup | null => key === AUTHORED_PLAY_EFFECT_KEYS[0] ? 'plate' : null

export function authoredPlayProfile (type: PlayType): EffectProfile | null {
  if (type !== PlayType.Plate) return null
  return { key: AUTHORED_PLAY_EFFECT_KEYS[0], level: 1, label: '钢板', durationMs: 1000,
    flightMs: 260, shake: 'none', sound: null, haptic: 'none', dimTable: false, color: [255, 207, 112] }
}

/** Steel plate's existing authored placement; other patterns use program manifests. */
export function authoredPlacement (_group: AuthoredPlayEffectGroup): { scale: number, x: number, y: number } {
  const scale = .553571434020996
  return { scale, x: 352 + 960 / 2 * scale - 640, y: 274 - 576 / 2 * scale }
}

export function fitAuthoredPlacement (group: AuthoredPlayEffectGroup, targetX: number, targetY: number, width = 1280, height = 720): { scale: number, x: number, y: number } {
  const placement = authoredPlacement(group)
  const canvasWidth = 960, canvasHeight = 576
  const availableWidth = width > 0 ? width : 1280, availableHeight = height > 0 ? height : 720
  const scale = Math.min(placement.scale, availableWidth / canvasWidth, availableHeight / canvasHeight)
  const ratio = scale / placement.scale
  const limitX = Math.max(0, (availableWidth - canvasWidth * scale) / 2)
  const limitY = Math.max(0, (availableHeight - canvasHeight * scale) / 2)
  return { scale, x: Math.max(-limitX, Math.min(limitX, targetX + placement.x * ratio)),
    y: Math.max(-limitY, Math.min(limitY, targetY + placement.y * ratio)) }
}

/** Includes blank timeline slots and gives the last frame its full 1/fps duration. */
export function sequenceFrameAt (elapsed: number, fps: number, count: number): number | null {
  if (!Number.isFinite(elapsed) || elapsed < 0 || fps <= 0 || count <= 0) return null
  const index = Math.floor((elapsed + 1e-9) * fps)
  return index < count ? index : null
}
