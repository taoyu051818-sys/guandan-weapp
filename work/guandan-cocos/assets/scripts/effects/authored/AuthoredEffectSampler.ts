import type { EffectQuality } from '../EffectTypes'
import type { AuthoredEffectLayer } from './AuthoredEffectTypes'

const requireFinite = (value: number, field: string): number => {
  if (!Number.isFinite(value)) throw new Error(`${field} must be finite`)
  return value
}
export const requirePositive = (value: number, field: string): number => {
  if (requireFinite(value, field) <= 0) throw new Error(`${field} must be > 0`)
  return value
}
/** Time conversion never rounds milliseconds or accumulates truncated frame lengths. */
export const frameToMs = (frame: number, fps: number): number => requireFinite(requireFinite(frame, 'frame') * 1000 / requirePositive(fps, 'fps'), 'milliseconds')
export const msToFrame = (timeMs: number, fps: number): number => requireFinite(requireFinite(timeMs, 'timeMs') * requirePositive(fps, 'fps') / 1000, 'frame')
/** Wall elapsed -> source time. 0.9 is slower; 2 is twice as fast. */
export const applyPlaybackRate = (timeMs: number, playbackRate: number): number => requireFinite(requireFinite(timeMs, 'timeMs') * requirePositive(playbackRate, 'playbackRate'), 'sourceTimeMs')
export const clampOpacity = (opacity: number): number => Math.round(Math.max(0, Math.min(255, requireFinite(opacity, 'opacity'))))
/** Correct only floating-point noise at integral boundaries, not frame timing. */
export const snapFrameBoundary = (frame: number): number => Math.abs(frame - Math.round(frame)) <= 1e-7 ? Math.round(frame) : frame
export const safeSourceFrame = (sourceFrame: number, frameCount: number): number => {
  if (!Number.isSafeInteger(frameCount) || frameCount <= 0 || !Number.isFinite(sourceFrame)) return -1
  return Math.max(0, Math.min(frameCount - 1, Math.floor(sourceFrame)))
}

export type AuthoredSampleState = {
  x: number, y: number, scaleX: number, scaleY: number, rotationDeg: number,
  opacity: number, visible: boolean, sourceFrame: number,
}
export const createAuthoredSampleState = (): AuthoredSampleState => ({ x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0, opacity: 255, visible: false, sourceFrame: 0 })
const lerp = (a: number, b: number, ratio: number): number => a * (1 - ratio) + b * ratio

/** Writes into caller-owned storage; visibility and image indices use left-sample hold. */
export function sampleAuthoredLayer (layer: AuthoredEffectLayer, sourceTimeMs: number, fps: number, out: AuthoredSampleState): AuthoredSampleState {
  const frame = snapFrameBoundary(msToFrame(sourceTimeMs, fps))
  const local = Math.max(0, Math.min(layer.samples.length - 1, frame - layer.startFrame))
  const index = Math.floor(local)
  const a = layer.samples[index]
  const b = layer.samples[Math.min(index + 1, layer.samples.length - 1)]
  if (!a || !b) { out.visible = false; return out }
  const ratio = local - index
  out.x = lerp(a.position[0], b.position[0], ratio)
  out.y = lerp(a.position[1], b.position[1], ratio)
  out.scaleX = lerp(a.scale[0], b.scale[0], ratio)
  out.scaleY = lerp(a.scale[1], b.scale[1], ratio)
  // No shortest-angle wrapping: an authored multi-turn rotation must keep its turns.
  out.rotationDeg = lerp(a.rotationDeg, b.rotationDeg, ratio)
  out.opacity = clampOpacity(lerp(a.opacity, b.opacity, ratio))
  out.visible = frame >= layer.startFrame && frame < layer.endFrame && a.visible
  out.sourceFrame = a.sourceFrame ?? 0
  return out
}

/** Copies only the layer list; never mutates manifest ordering. */
export const selectAuthoredLayers = (layers: readonly AuthoredEffectLayer[], quality: EffectQuality): AuthoredEffectLayer[] =>
  quality === 'off' ? [] : layers.map((layer, index) => ({ layer, index }))
    .filter(({ layer }) => layer.runtime && layer.enabledQualities.includes(quality))
    .sort((a, b) => a.layer.order - b.layer.order || a.index - b.index)
    .map(({ layer }) => layer)
