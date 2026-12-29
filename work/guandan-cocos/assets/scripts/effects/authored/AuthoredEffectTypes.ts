import type { EffectQuality } from '../EffectTypes'

export type AuthoredVisibleQuality = Exclude<EffectQuality, 'off'>
export type AuthoredPoint = readonly [number, number]
export type AuthoredCoordinateSpace = 'impact-local' | 'design-root'

/** Dense samples, one per design frame. Rotation is unwrapped Cocos CCW degrees. */
export type AuthoredLayerSample = Readonly<{
  position: AuthoredPoint
  scale: AuthoredPoint
  rotationDeg: number
  opacity: number
  visible: boolean
  /** Integer index into the prepared sequence; held until the next design sample. */
  sourceFrame?: number
}>

export type AuthoredEffectEvent = Readonly<{ name: string, frame: number }>

export type AuthoredLayerBase = Readonly<{
  id: string
  /** Version 2 only; absent defaults to the version 1 normal-alpha behavior. */
  blendMode?: 'normal' | 'add' | 'screen'
  runtime: boolean
  /** Ascending painter order; equal orders preserve manifest array order. */
  order: number
  enabledQualities: readonly AuthoredVisibleQuality[]
  contentSize: AuthoredPoint
  /** Normalized bottom-left Cocos pivot; values outside 0..1 are allowed. */
  anchor: AuthoredPoint
  startFrame: number
  /** Exclusive; sample count is endFrame - startFrame. */
  endFrame: number
  samples: readonly AuthoredLayerSample[]
}>

export type AuthoredEffectLayer = AuthoredLayerBase & (
  | Readonly<{ kind: 'sprite', assetId: string, sequenceId?: never }>
  | Readonly<{ kind: 'sequence', sequenceId: string, assetId?: never }>
  | Readonly<{ kind: 'null', assetId?: never, sequenceId?: never }>
)
