import { PlayType } from '../core/generated'
import { COMMERCIAL_BOMB_EFFECT_KEYS, isCommercialBombEffectKey } from './ArchivedPlayVisuals'
import type { EffectProfile } from './EffectTypes'

export const AUTHORED_PLAY_EFFECT_KEYS = Object.freeze(['authored-triple-with-pair-v1', 'authored-plate-v19', 'authored-straight-v02'] as const)
export const APPROVED_PLAY_EFFECT_KEYS = Object.freeze([...COMMERCIAL_BOMB_EFFECT_KEYS, ...AUTHORED_PLAY_EFFECT_KEYS])
export const TAP_SEQUENCE_ORDER = Object.freeze(['tap_01_spade', 'tap_02_heart', 'tap_03_club', 'tap_04_diamond', 'tap_05_fa', 'tap_06_fu', 'tap_07_ji', 'tap_08_cai'])
export type AuthoredEffectGroup = 'triple-with-pair' | 'plate' | 'straight' | 'tap' | 'shop' | 'four-bomb-v06'
type AuthoredPlayEffectGroup = 'triple-with-pair' | 'plate' | 'straight'

export const isAuthoredPlayEffectKey = (key: string): boolean => AUTHORED_PLAY_EFFECT_KEYS.some(value => value === key)
export const isApprovedPlayEffectKey = (key: string): boolean => isCommercialBombEffectKey(key) || isAuthoredPlayEffectKey(key)
export const authoredGroupForKey = (key: string): AuthoredPlayEffectGroup | null =>
  key === AUTHORED_PLAY_EFFECT_KEYS[0] ? 'triple-with-pair' : key === AUTHORED_PLAY_EFFECT_KEYS[1] ? 'plate' : key === AUTHORED_PLAY_EFFECT_KEYS[2] ? 'straight' : null

export function authoredPlayProfile (type: PlayType): EffectProfile | null {
  const group = type === PlayType.TripleWithPair ? 'triple-with-pair' : type === PlayType.Plate ? 'plate' : type === PlayType.Straight ? 'straight' : null
  if (!group) return null
  return { key: group === 'plate' ? AUTHORED_PLAY_EFFECT_KEYS[1] : group === 'straight' ? AUTHORED_PLAY_EFFECT_KEYS[2] : AUTHORED_PLAY_EFFECT_KEYS[0],
    level: 1, label: group === 'plate' ? '钢板' : group === 'straight' ? '顺子' : '三带二', durationMs: group === 'triple-with-pair' ? 1200 : 1000,
    flightMs: 260, shake: 'none', sound: null, haptic: 'none', dimTable: false, color: [255, 207, 112] }
}

/** Convert the AE reference canvas center to a Cocos offset from the real card group. */
export function authoredPlacement (group: AuthoredPlayEffectGroup): { scale: number, x: number, y: number } {
  if (group === 'triple-with-pair') return { scale: .5, x: 0, y: -24 }
  // The v02 preview places the 512x256 canvas at (384,190) around cards centered at (640,274).
  if (group === 'straight') return { scale: 1, x: 0, y: -44 }
  const scale = .553571434020996
  return { scale, x: 352 + 960 / 2 * scale - 640, y: 274 - 576 / 2 * scale }
}

export function fitAuthoredPlacement (group: AuthoredPlayEffectGroup, targetX: number, targetY: number, width = 1280, height = 720): { scale: number, x: number, y: number } {
  const placement = authoredPlacement(group)
  const canvasWidth = group === 'plate' ? 960 : 512, canvasHeight = group === 'plate' ? 576 : 256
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
