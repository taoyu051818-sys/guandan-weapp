import { isValid, type Material, type SpriteFrame } from 'cc'
import type { AuthoredEffectLayer } from './AuthoredEffectTypes'

/** Prepared by the concrete renderer. No loader, path, catalog ID or global cache here. */
export type AuthoredEffectAssets = Readonly<{
  sprites: ReadonlyMap<string, SpriteFrame>
  sequences: ReadonlyMap<string, readonly SpriteFrame[]>
  /** Shared, prepared premultiplied UI materials, selected solely by manifest blendMode. */
  blendMaterials?: ReadonlyMap<'screen' | 'add', Material>
}>

export class AuthoredAssetUnavailableError extends Error {}

/** Per-playback snapshot/lease; deduplicates shared frames and balances only its own refs. */
export class AuthoredEffectAssetLease {
  private readonly sprites = new Map<string, SpriteFrame>()
  private readonly sequences = new Map<string, readonly SpriteFrame[]>()
  private readonly retained: (SpriteFrame | Material)[] = []
  private readonly materials = new Map<string, Material>()

  public constructor (effectId: string, layers: readonly AuthoredEffectLayer[], assets: AuthoredEffectAssets) {
    const unique = new Set<SpriteFrame | Material>()
    const check = (frame: SpriteFrame | undefined, layerId: string, field: string): SpriteFrame => {
      if (!frame || !isValid(frame, true)) throw new AuthoredAssetUnavailableError(`[${effectId} / ${layerId} / ${field}] missing or destroyed SpriteFrame`)
      unique.add(frame)
      return frame
    }
    // Validate all selected assets before adding refs or creating nodes.
    for (const layer of layers) {
      if (layer.kind !== 'null' && layer.blendMode && layer.blendMode !== 'normal') {
        const material = assets.blendMaterials?.get(layer.blendMode)
        if (!material || !isValid(material, true)) throw new AuthoredAssetUnavailableError(`[${effectId} / ${layer.id} / blendMode] missing prepared ${layer.blendMode} material`)
        unique.add(material)
        this.materials.set(layer.blendMode, material)
      }
      if (layer.kind === 'sprite') this.sprites.set(layer.assetId, check(assets.sprites.get(layer.assetId), layer.id, layer.assetId))
      if (layer.kind === 'sequence') {
        const frames = assets.sequences.get(layer.sequenceId)
        if (!frames?.length) throw new AuthoredAssetUnavailableError(`[${effectId} / ${layer.id} / ${layer.sequenceId}] empty or missing sequence`)
        const snapshot: SpriteFrame[] = []
        for (let i = 0; i < frames.length; i += 1) snapshot.push(check(frames[i], layer.id, `${layer.sequenceId}[${i}]`))
        this.sequences.set(layer.sequenceId, snapshot)
      }
    }
    try {
      unique.forEach(frame => { frame.addRef(); this.retained.push(frame) })
    } catch (error) {
      const failures = this.release()
      if (failures.length) throw new Error(`[${effectId} / assets] retain failed: ${String(error)}; release failed: ${failures.map(String).join('; ')}`)
      throw error
    }
  }

  public blendMaterial (mode: string | undefined): Material | null { return this.materials.get(mode ?? 'normal') ?? null }

  public sprite (id: string): SpriteFrame | null { return this.sprites.get(id) ?? null }
  public sequence (id: string): readonly SpriteFrame[] { return this.sequences.get(id) ?? [] }

  /** Clear bindings first, then call this. Loader/cache-owned references remain untouched. */
  public release (): unknown[] {
    this.materials.clear()
    this.sprites.clear()
    this.sequences.clear()
    const failures: unknown[] = []
    for (const frame of this.retained) {
      try { frame.decRef() } catch (error) { failures.push(error) }
    }
    this.retained.length = 0
    return failures
  }
}
