import type { AuthoredCoordinateSpace, AuthoredEffectEvent, AuthoredEffectLayer } from './AuthoredEffectTypes'

/** Versions 1/2 describe flattened 2D layers. Version 2 adds explicit per-layer blend modes. */
export type AuthoredEffectManifest = Readonly<{
  schemaVersion: 1 | 2
  effectId: string
  designWidth: number
  designHeight: number
  fps: number
  /** N frames occupy [0, N / fps); sample N-1 is held through the last interval. */
  totalFrames: number
  /** Derived from totalFrames / fps, never from an integer frame duration. */
  durationMs: number
  /** impact-local: x right/y up; design-root: AE top-left x right/y down. */
  coordinateSpace: AuthoredCoordinateSpace
  layers: readonly AuthoredEffectLayer[]
  /** Names are unique per playback. A frame at totalFrames is a completion event. */
  events: readonly AuthoredEffectEvent[]
}>
