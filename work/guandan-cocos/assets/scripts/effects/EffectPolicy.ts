export type EffectPolicy = Readonly<{
  /** Controls future major effects without interrupting active instances. */
  majorEffectsEnabled: boolean
  /** Visual playback never captures gameplay input. */
  allowInputDuringEffect: true
}>

export type EffectPolicyOverrides = Partial<Pick<EffectPolicy, 'majorEffectsEnabled'>>

export const DEFAULT_EFFECT_POLICY: EffectPolicy = Object.freeze({
  majorEffectsEnabled: true,
  allowInputDuringEffect: true,
})

/** Normalizes settings for future triggers; active effects retain their own lifetime. */
export const resolveEffectPolicy = (overrides: EffectPolicyOverrides = {}): EffectPolicy => Object.freeze({
  majorEffectsEnabled: overrides.majorEffectsEnabled !== false,
  allowInputDuringEffect: true,
})
