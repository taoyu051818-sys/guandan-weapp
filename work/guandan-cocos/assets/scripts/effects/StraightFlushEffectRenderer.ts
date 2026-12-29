import { JsonAsset, Material, Rect, Size, SpriteFrame, Texture2D, Vec2, isValid } from 'cc'
import { PlayType } from '../core/generated'
import { GameAssetLoadController, loadGameAssetAsync, type GameAssetLoadSignal } from '../services/GameAssetLoader'
import { EFFECT_LAYERS } from './EffectDesignSystem'
import { EffectHandle } from './EffectHandle'
import type { EffectRenderContext } from './EffectRenderContext'
import type { EffectRenderer } from './EffectRenderer'
import { STRAIGHT_FLUSH_VFX, configureStraightFlushManifest, validateStraightFlushAdvanced, type StraightFlushVfxOptions } from './StraightFlushVfxConfig'
import type { AuthoredEffectAssets } from './authored/AuthoredEffectAssets'
import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
import { parseAuthoredEffectManifest } from './authored/AuthoredEffectManifestValidator'
import { playAuthoredEffect } from './authored/AuthoredEffectRuntime'
import { selectAuthoredLayers, requirePositive } from './authored/AuthoredEffectSampler'

type Page = { id: string, size: [number, number] }
type Frame = { page: string, rect: [number, number, number, number], originalSize: [number, number], offset: [number, number] }
type FrameMap = { version: number, pages: Page[], frames: Record<string, Frame>, sprites: Record<string, string>, sequences: Record<string, string[]> }
type Prepared = { manifest: AuthoredEffectManifest, assets: AuthoredEffectAssets, frames: SpriteFrame[], textures: Texture2D[], materials: Material[] }
export type StraightFlushAssetLoader = Readonly<{
  json: (path: string, signal: GameAssetLoadSignal) => Promise<unknown>
  material: (path: string, signal: GameAssetLoadSignal) => Promise<Material>
  texture: (path: string, signal: GameAssetLoadSignal) => Promise<Texture2D>
}>
const loader: StraightFlushAssetLoader = {
  json: async (path, signal) => (await loadGameAssetAsync(path, JsonAsset, { signal })).json,
  material: (path, signal) => loadGameAssetAsync(path, Material, { signal }),
  texture: (path, signal) => loadGameAssetAsync(path, Texture2D, { signal }),
}
const release = (prepared: Prepared): void => {
  prepared.frames.forEach(frame => { frame.decRef(false); frame.destroy() })
  prepared.materials.forEach(material => material.decRef())
  prepared.materials.length = 0
  prepared.textures.forEach(texture => texture.decRef())
  prepared.frames.length = 0
  prepared.textures.length = 0
}
const frameMap = (value: unknown): FrameMap => {
  const map = value as FrameMap
  if (!map || map.version !== 1 || !Array.isArray(map.pages) || !map.frames || !map.sprites || !map.sequences) throw new Error('Invalid straight-flush frame map')
  const ids = new Set<string>()
  for (const page of map.pages) {
    if (typeof page.id !== 'string' || ids.has(page.id) || !Array.isArray(page.size) || page.size.length !== 2 || !page.size.every(n => Number.isInteger(n) && n > 0 && n <= 2048)) throw new Error('Invalid/duplicate texture page')
    ids.add(page.id)
  }
  for (const frame of Object.values(map.frames)) {
    const page = map.pages.find(p => p.id === frame.page)
    if (!page || !Array.isArray(frame.rect) || frame.rect.length !== 4 || !frame.rect.every(Number.isInteger) || frame.rect[0] < 0 || frame.rect[1] < 0 || frame.rect[2] <= 0 || frame.rect[3] <= 0 || frame.rect[0] + frame.rect[2] > page.size[0] || frame.rect[1] + frame.rect[3] > page.size[1]) throw new Error('Frame rectangle outside texture')
    if (!Array.isArray(frame.originalSize) || frame.originalSize.length !== 2 || !frame.originalSize.every(n => Number.isFinite(n) && n > 0) || !Array.isArray(frame.offset) || frame.offset.length !== 2 || !frame.offset.every(Number.isFinite)) throw new Error('Invalid original size/trim offset')
  }
  return map
}

/** Approved V33. Ordinary voice/haptics stay with the existing coordinator. */
export class StraightFlushEffectRenderer implements EffectRenderer {
  private readonly prepared = new Map<string, Prepared>()
  private readonly pending = new Map<string, Promise<boolean>>()
  private readonly aborts = new Set<GameAssetLoadController>()
  private readonly active = new Set<EffectHandle>()
  private disposed = false
  private renderDepth = 0
  private readonly options: StraightFlushVfxOptions

  public constructor (options: StraightFlushVfxOptions = {}, private readonly assetsLoader: StraightFlushAssetLoader = loader) {
    this.options = { ...options, advanced: { ...options.advanced } }
    requirePositive(options.playbackRate ?? STRAIGHT_FLUSH_VFX.playbackRate, 'playbackRate')
    requirePositive(options.effectScale ?? STRAIGHT_FLUSH_VFX.effectScale, 'effectScale')
    validateStraightFlushAdvanced(this.options)
  }

  public supports (context: EffectRenderContext): boolean {
    return !this.disposed && context.profile.key === STRAIGHT_FLUSH_VFX.effectKey && context.quality !== 'off' && (!context.event || context.event.action.type === PlayType.StraightFlush)
  }

  public async prepare (context: EffectRenderContext): Promise<boolean> {
    if (!this.supports(context)) return false
    const quality = context.quality
    if (this.prepared.has('full') || this.prepared.has(quality)) return true
    const pending = this.pending.get(quality)
    if (pending) return pending
    const abort = new GameAssetLoadController()
    this.aborts.add(abort)
    const request = this.load(context, abort.signal).then(prepared => {
      if (this.disposed) { release(prepared); return false }
      this.prepared.set(quality, prepared)
      return true
    }).catch(error => {
      if (!this.disposed) context.services?.reportError?.(STRAIGHT_FLUSH_VFX.effectKey, error)
      return false
    }).finally(() => { this.aborts.delete(abort); this.pending.delete(quality) })
    this.pending.set(quality, request)
    return request
  }

  public render (context: EffectRenderContext): EffectHandle {
    if (context.quality === 'off') return EffectHandle.completed('quality-off')
    if (!this.supports(context)) return EffectHandle.completed('unavailable')
    const prepared = this.prepared.get('full') ?? this.prepared.get(context.quality)
    if (!prepared) return EffectHandle.completed('unavailable')
    this.renderDepth++
    const handle = playAuthoredEffect({
      context, manifest: prepared.manifest, assets: prepared.assets,
      playbackRate: this.options.playbackRate ?? STRAIGHT_FLUSH_VFX.playbackRate,
      effectScale: this.options.effectScale ?? STRAIGHT_FLUSH_VFX.effectScale,
      rootLayer: EFFECT_LAYERS.COPY,
    })
    this.renderDepth--
    this.active.add(handle)
    handle.onFinish(() => this.active.delete(handle))
    if (this.disposed) { handle.cancel('destroyed'); this.releaseCaches() }
    return handle
  }

  public dispose (): void {
    this.disposed = true
    this.aborts.forEach(abort => abort.abort())
    this.active.forEach(handle => handle.cancel('destroyed'))
    this.active.clear()
    if (this.renderDepth === 0) this.releaseCaches()
  }

  private releaseCaches (): void {
    this.prepared.forEach(release)
    this.prepared.clear()
    this.pending.clear()
  }

  private async load (context: EffectRenderContext, signal: GameAssetLoadSignal): Promise<Prepared> {
    const path = (id: string): string => {
      const value = context.assets.resolveRuntimePath(id, context.quality)
      if (!value) throw new Error(`StraightFlush asset unavailable: ${id}`)
      return value
    }
    const [rawManifest, rawFrames] = await Promise.all([
      this.assetsLoader.json(path(STRAIGHT_FLUSH_VFX.manifestAssetId), signal),
      this.assetsLoader.json(path(STRAIGHT_FLUSH_VFX.frameMapAssetId), signal),
    ])
    const manifest = parseAuthoredEffectManifest(configureStraightFlushManifest(parseAuthoredEffectManifest(rawManifest), this.options))
    if (manifest.effectId !== STRAIGHT_FLUSH_VFX.effectKey) throw new Error('Wrong straight-flush manifest')
    const map = frameMap(rawFrames)
    const layers = selectAuthoredLayers(manifest.layers, context.quality)
    const ids = new Set<string>()
    for (const layer of layers) {
      if (layer.kind === 'sprite') {
        const id = map.sprites[layer.assetId]
        if (!id || !map.frames[id]) throw new Error(`Missing sprite ${layer.assetId}`)
        ids.add(id)
      } else if (layer.kind === 'sequence') {
        const frames = map.sequences[layer.sequenceId]
        if (!frames?.length) throw new Error(`Missing sequence ${layer.sequenceId}`)
        frames.forEach(id => { if (!map.frames[id]) throw new Error(`Missing frame ${id}`); ids.add(id) })
      }
    }
    const pageIds = new Set(Array.from(ids).map(id => map.frames[id].page))
    const pages = map.pages.filter(page => pageIds.has(page.id))
    const modes = (['screen', 'add'] as const).filter(mode => layers.some(layer => layer.blendMode === mode))
    const [textures, materials] = await Promise.all([
      Promise.all(pages.map(page => this.assetsLoader.texture(path(page.id), signal))),
      Promise.all(modes.map(mode => this.assetsLoader.material(path(`straight-flush-v2.blend-${mode}`), signal))),
    ])
    if (this.disposed || signal.aborted) throw new Error('StraightFlush preparation cancelled')
    const prepared: Prepared = { manifest, assets: { sprites: new Map(), sequences: new Map() }, frames: [], textures: [], materials: [] }
    try {
      const blendMaterials = new Map<'screen' | 'add', Material>()
      for (let i = 0; i < modes.length; i++) {
        const mode = modes[i], material = materials[i]
        if (this.disposed || signal.aborted || !isValid(material, true)) throw new Error('StraightFlush material preparation cancelled')
        material.addRef(); prepared.materials.push(material); blendMaterials.set(mode, material)
      }
      const byPage = new Map<string, Texture2D>()
      pages.forEach((page, i) => {
        const texture = textures[i]
        if (!isValid(texture, true) || texture.width !== page.size[0] || texture.height !== page.size[1]) throw new Error('Texture dimensions differ from audited frame map')
        texture.addRef(); prepared.textures.push(texture); byPage.set(page.id, texture)
      })
      const byId = new Map<string, SpriteFrame>()
      ids.forEach(id => {
        const info = map.frames[id], frame = new SpriteFrame()
        frame.addRef(); prepared.frames.push(frame)
        frame.reset({ texture: byPage.get(info.page)!, rect: new Rect(...info.rect), originalSize: new Size(...info.originalSize), offset: new Vec2(...info.offset) })
        frame.packable = false
        byId.set(id, frame)
      })
      const sprites = new Map<string, SpriteFrame>(), sequences = new Map<string, readonly SpriteFrame[]>()
      layers.forEach(layer => {
        if (layer.kind === 'sprite') sprites.set(layer.assetId, byId.get(map.sprites[layer.assetId])!)
        if (layer.kind === 'sequence') sequences.set(layer.sequenceId, map.sequences[layer.sequenceId].map(id => byId.get(id)!))
      })
      prepared.assets = { sprites, sequences, blendMaterials }
      return prepared
    } catch (error) { release(prepared); throw error }
  }
}
