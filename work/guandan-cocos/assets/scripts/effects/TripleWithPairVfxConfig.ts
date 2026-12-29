/** Global tuning only; defaults reproduce the approved 30fps / 36-frame master. */
export const TRIPLE_WITH_PAIR_VFX = Object.freeze({
  effectKey: 'triple-with-pair-v2',
  manifestAssetId: 'triple-with-pair-v2.manifest',
  frameMapAssetId: 'triple-with-pair-v2.frame-map',
  playbackRate: 1,
  effectScale: 1,
})
export type TripleWithPairVfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>
