/** Global tuning only; defaults reproduce the approved 30fps / 36-frame master. */
export const TUBE_VFX = Object.freeze({
  effectKey: 'tube-v2',
  manifestAssetId: 'tube-v2.manifest',
  frameMapAssetId: 'tube-v2.frame-map',
  playbackRate: 1,
  effectScale: 1,
})
export type TubeVfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>
