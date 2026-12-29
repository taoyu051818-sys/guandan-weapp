/** Defaults reproduce the approved 30 fps / 30-frame V19 master. */
export const PLATE_VFX = Object.freeze({
  effectKey: 'plate-v2',
  manifestAssetId: 'plate-v2.manifest',
  frameMapAssetId: 'plate-v2.frame-map',
  playbackRate: 1,
  effectScale: 1,
  impactSound: null,
  cardReaction: 'none',
})
export type PlateVfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>

/** Union of 30 native AE effect alpha bounds, relative to the real-card target;
 * one design pixel of guard. The source timeline itself is never moved or rescaled per layer. */
export const PLATE_TARGET_BOUNDS = Object.freeze({ left: -186, right: 127, bottom: 49, top: 272 })
export const fitPlateScaleToViewport = (requested: number, fit: number, x: number, y: number, width: number, height: number): number => {
  const b = PLATE_TARGET_BOUNDS
  const maxScale = Math.min((width / 2 + x) / (-b.left * fit), (width / 2 - x) / (b.right * fit), (height / 2 - y) / (b.top * fit))
  // Outside-viewport targets are not normal game layouts; keep a finite positive scale.
  return Math.min(requested, Math.max(0.01, maxScale))
}
