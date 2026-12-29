import type { EffectLayer } from '../EffectDesignSystem'
import type { EffectRenderContext } from '../EffectRenderContext'
import type { AuthoredEffectAssets } from './AuthoredEffectAssets'
import type { AuthoredEffectManifest } from './AuthoredEffectManifest'

export type AuthoredEffectRuntimeOptions = Readonly<{
  context: EffectRenderContext
  manifest: AuthoredEffectManifest
  assets: AuthoredEffectAssets
  /** Finite positive wall-time multiplier. Effective duration = source duration / rate. */
  playbackRate?: number
  /** Finite positive visual multiplier on one content root, after responsive contain fit. */
  effectScale?: number
  root?: 'topRoot' | 'flightRoot'
  /** Semantic order of the entire effect among existing effects, not internal layer order. */
  rootLayer?: EffectLayer
  /** Synchronous notification only; this runtime never dispatches sound/haptic/card feedback. */
  onEvent?: (name: string) => void
}>
