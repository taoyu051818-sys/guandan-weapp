import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
import { parseAuthoredEffectManifest } from './authored/AuthoredEffectManifestValidator'
export type Bomb05Recipe = Readonly<{ recipeVersion: 1, effectId: 'five-bomb-v7', durationFrames: number, durationSeconds: number, fps: number, impactRingEnabled: false, extraParticlesEnabled: false, timeline: AuthoredEffectManifest }>
export function parseBomb05Recipe(value: unknown): Bomb05Recipe {
  const recipe = value as Bomb05Recipe
  if (!recipe || recipe.recipeVersion !== 1 || recipe.effectId !== 'five-bomb-v7' || recipe.impactRingEnabled !== false || recipe.extraParticlesEnabled !== false) throw Error('Invalid Bomb05 V07 recipe')
  const timeline = parseAuthoredEffectManifest(recipe.timeline)
  if (!Number.isFinite(recipe.durationSeconds) || timeline.effectId !== recipe.effectId || timeline.totalFrames !== recipe.durationFrames || timeline.fps !== recipe.fps || Math.abs(recipe.durationSeconds - timeline.totalFrames / timeline.fps) > 1e-9) throw Error('Inconsistent Bomb05 recipe timing')
  const smoke = timeline.layers.find(layer => layer.id === 'BOMB05_SMOKE')
  if (!smoke || timeline.layers.some(layer => layer !== smoke && layer.order >= smoke.order)) throw Error('Bomb05 smoke must be foreground')
  return { ...recipe, timeline }
}
