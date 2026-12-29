/** Mobile conversion of the supplied 56-frame / 60fps fireball; no retiming. */
export const SIX_BOMB_FIREBALL_VFX = Object.freeze({
  effectKey: 'six-bomb-fireball-v1',
  manifestAssetId: 'six-bomb-fireball-v1.manifest',
  frameMapAssetId: 'six-bomb-fireball-v1.frame-map',
  playbackRate: 1,
  effectScale: 1,
})
export type SixBombFireballVfxOptions = Readonly<{ playbackRate?: number, effectScale?: number }>
