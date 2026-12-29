import { PlayType, type PlayAction } from '../core/generated'
import type { EffectProfile, EffectQuality } from './EffectTypes'
import { isProgramPlayEffectKey } from './AuthoredEffectPolicy'

const profile = (value: EffectProfile): EffectProfile => value

// Normal card plays rely on the human announcement only. The former generic
// electronic "card" sound overlapped the voice and made both less legible.
const normal = profile({ key: 'play-normal', level: 0, label: '', durationMs: 0, flightMs: 260, shake: 'none', sound: null, haptic: 'light', dimTable: false, color: [116, 220, 198] })
const pass = profile({ key: 'pass', level: 0, label: '', durationMs: 0, flightMs: 0, shake: 'none', sound: 'pass', haptic: 'none', dimTable: false, color: [116, 220, 198] })

/** Converts rule semantics into art direction. Rules never reference concrete assets. */
export class EffectProfileResolver {
  public resolve (action: PlayAction, quality: EffectQuality): EffectProfile {
    if (action.type === PlayType.Pass) return this.applyQuality(pass, quality)
    if (action.type === PlayType.StraightFlush) {
      return this.applyQuality({ ...normal, key: 'straight-flush-v2', level: 2, label: '同花顺', durationMs: 2000, haptic: 'medium' }, quality)
    }
    if (action.type === PlayType.Straight) {
      return this.applyQuality({ ...normal, key: 'straight-v2', level: 1, label: '顺子', durationMs: 30 / 30 * 1000 }, quality)
    }
    if (action.type === PlayType.TripleWithPair) {
      return this.applyQuality({ ...normal, key: 'triple-with-pair-v2', level: 1, label: '三带二', durationMs: 36 / 30 * 1000 }, quality)
    }
    if (action.type === PlayType.Plate) {
      return this.applyQuality({ ...normal, key: 'plate-v2', level: 1, label: '钢板', durationMs: 1000 }, quality)
    }
    if (action.type === PlayType.Tube) {
      return this.applyQuality({ ...normal, key: 'tube-v2', level: 1, label: '三连对', durationMs: 1200 }, quality)
    }
    if (action.type === PlayType.Bomb) {
      const count = action.resolution?.length ?? action.cards.length
      if (count < 4) return this.applyQuality(normal, quality)
      const level = count >= 8 ? 3 : 2
      if (count === 4) {
        return this.applyQuality({ key: 'four-bomb-v2', level, label: '四张炸弹', durationMs: 34 / 30 * 1000, flightMs: 300, shake: 'light', sound: 'bomb', haptic: 'medium', dimTable: false, color: [255, 139, 61] }, quality)
      }
      if (count === 5) {
        return this.applyQuality({ key: 'five-bomb-v7', level, label: '五张炸弹', durationMs: 34 / 30 * 1000, flightMs: 300, shake: 'light', sound: 'bomb', haptic: 'medium', dimTable: false, color: [255, 139, 61] }, quality)
      }
      if (count === 6) {
        return this.applyQuality({ key: 'six-bomb-fireball-v1', level, label: '六张炸弹', durationMs: 56 / 60 * 1000, flightMs: 300, shake: 'medium', sound: 'bomb', haptic: 'heavy', dimTable: false, color: [255, 121, 45] }, quality)
      }
      if (count === 7) return this.applyQuality({ key: 'seven-bomb-v3-b75', level, label: '七张炸弹', durationMs: 29 / 30 * 1000, flightMs: 300, shake: 'medium', sound: 'bomb', haptic: 'heavy', dimTable: false, color: [255, 139, 61] }, quality)
      return this.applyQuality({ key: 'bomb-large', level, label: `${count}张炸弹`, durationMs: 760, flightMs: 300, shake: 'strong', sound: 'bomb', haptic: 'heavy', dimTable: true, color: [255, 139, 61] }, quality)
    }
    // Other ordinary patterns retain the real flight and one human announcement.
    // Their previously rejected generic visual effects remain archived.
    return this.applyQuality(normal, quality)
  }

  private applyQuality (source: EffectProfile, quality: EffectQuality): EffectProfile {
    if (quality === 'full') return source
    if (quality === 'reduced') return { ...source, level: Math.min(source.level, 1) as 0 | 1, durationMs: isProgramPlayEffectKey(source.key) ? source.durationMs : Math.min(source.durationMs, 420), flightMs: Math.min(source.flightMs, 240), shake: 'none', haptic: 'none', dimTable: false }
    // Visual quality does not mute sound; the independent sound setting owns that choice.
    return { ...source, key: 'none', level: 0, label: '', durationMs: 0, flightMs: 0, shake: 'none', haptic: 'none', dimTable: false }
  }
}
