import { PlayType } from '../core/generated'
import { generateBomb05ParticleRGBA, parseBomb05Recipe } from './Bomb05ParticleSource'
import { JsonAsset, Rect, Size, SpriteFrame, Texture2D, Vec2, isValid } from 'cc'
import { GameAssetLoadController, loadGameAssetAsync, type GameAssetLoadSignal } from '../services/GameAssetLoader'
import { EFFECT_LAYERS } from './EffectDesignSystem'
import { EffectHandle } from './EffectHandle'
import type { EffectRenderContext } from './EffectRenderContext'
import type { EffectRenderer } from './EffectRenderer'
import { BOMB05_VFX, configureBomb05Manifest, type Bomb05VfxOptions } from './Bomb05VfxConfig'
import type { AuthoredEffectAssets } from './authored/AuthoredEffectAssets'
import type { AuthoredEffectManifest } from './authored/AuthoredEffectManifest'
import { parseAuthoredEffectManifest } from './authored/AuthoredEffectManifestValidator'
import { playAuthoredEffect } from './authored/AuthoredEffectRuntime'
import { selectAuthoredLayers, requirePositive } from './authored/AuthoredEffectSampler'

type Page = { id: string, size: [number, number] }
type Frame = { page: string, rect: [number, number, number, number], originalSize: [number, number], offset: [number, number] }
type FrameMap = { version: number, pages: Page[], frames: Record<string, Frame>, sprites: Record<string, string>, sequences: Record<string, string[]> }
type Prepared = { manifest: AuthoredEffectManifest, assets: AuthoredEffectAssets, frames: SpriteFrame[], textures: Texture2D[], generatedTexture: Texture2D | null }
export type Bomb05AssetLoader = Readonly<{
  json: (path: string, signal: GameAssetLoadSignal) => Promise<unknown>
  texture: (path: string, signal: GameAssetLoadSignal) => Promise<Texture2D>
}>
const loader: Bomb05AssetLoader = {
  json: async (path, signal) => (await loadGameAssetAsync(path, JsonAsset, { signal })).json,
  texture: (path, signal) => loadGameAssetAsync(path, Texture2D, { signal }),
}
const release = (prepared: Prepared): void => {
  prepared.frames.forEach(frame => { frame.decRef(false); frame.destroy() })
  prepared.textures.forEach(texture => texture.decRef())
  prepared.frames.length = 0
  prepared.textures.length = 0
  if (prepared.generatedTexture?.isValid) prepared.generatedTexture.destroy()
  prepared.generatedTexture = null
}
const frameMap = (value: unknown): FrameMap => {
  const map = value as FrameMap
  if (!map || map.version !== 1 || !Array.isArray(map.pages) || !map.frames || !map.sprites || !map.sequences) throw new Error('Invalid five-bomb frame map')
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

/** Approved V03 impact, prepared once and played entirely by AuthoredEffectRuntime. */
export class Bomb05EffectRenderer implements EffectRenderer {
  private readonly prepared = new Map<string, Prepared>()
  private readonly pending = new Map<string, Promise<boolean>>()
  private readonly aborts = new Set<GameAssetLoadController>()
  private readonly active = new Set<EffectHandle>()
  private disposed = false
  private renderDepth = 0
  private readonly options: Bomb05VfxOptions

  public constructor (options: Bomb05VfxOptions = {}, private readonly assetsLoader: Bomb05AssetLoader = loader) {
    this.options = { ...options }
    requirePositive(options.playbackRate ?? BOMB05_VFX.playbackRate, 'playbackRate')
    requirePositive(options.effectScale ?? BOMB05_VFX.effectScale, 'effectScale')
  }

  public supports (context: EffectRenderContext): boolean {
    return !this.disposed && context.profile.key === BOMB05_VFX.effectKey && context.quality !== 'off' && (!context.event || (context.event.action.type === PlayType.Bomb && (context.event.action.resolution?.length ?? context.event.action.cards.length) === 5))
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
      if (!this.disposed) context.services?.reportError?.(BOMB05_VFX.effectKey, error)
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
    const feedback: EffectHandle[] = []
    let impacted = false
    const safe = (work: () => void): void => { try { work() } catch (error) { context.services?.reportError?.(BOMB05_VFX.effectKey, error) } }
    this.renderDepth++
    const handle = playAuthoredEffect({
      context, manifest: prepared.manifest, assets: prepared.assets,
      playbackRate: this.options.playbackRate ?? BOMB05_VFX.playbackRate,
      effectScale: this.options.effectScale ?? BOMB05_VFX.effectScale,
      rootLayer: EFFECT_LAYERS.COPY,
      onEvent: name => {
        if (name !== 'impact' || impacted || this.disposed) return
        impacted = true
        safe(() => context.services?.playSound?.(BOMB05_VFX.feedback.sound))
        safe(() => context.services?.vibrate?.(context.profile.haptic))
        if (context.quality === 'full') {
        safe(() => { const child = context.services?.shake?.(BOMB05_VFX.feedback.shake); if (child) feedback.push(child) })
        safe(() => {
          const child = context.services?.reactTableCards?.({ impactWorldPosition: context.targetWorldPosition?.clone() ?? context.roots.topRoot.worldPosition.clone(), strength: BOMB05_VFX.feedback.cardReaction })
          if (child) feedback.push(child)
        })
        }
        safe(() => context.services?.notifyImpact?.())
      },
    })
    this.renderDepth--
    handle.addCleanup(reason => {
      feedback.forEach(child => { if (child.isActive) { if (reason === 'completed') child.complete(); else child.cancel(reason) } })
      feedback.length = 0
    })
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
      if (!value) throw new Error(`Bomb05 asset unavailable: ${id}`)
      return value
    }
    const [rawManifest, rawFrames, rawRecipe] = await Promise.all([
      this.assetsLoader.json(path(BOMB05_VFX.manifestAssetId), signal),
      this.assetsLoader.json(path(BOMB05_VFX.frameMapAssetId), signal),
      this.assetsLoader.json(path(BOMB05_VFX.recipeAssetId), signal),
    ])
    const manifest = configureBomb05Manifest(parseAuthoredEffectManifest(rawManifest), this.options)
    if (manifest.effectId !== BOMB05_VFX.effectKey) throw new Error('Wrong five-bomb manifest')
    const recipe = parseBomb05Recipe(rawRecipe)
    const proceduralId = BOMB05_VFX.particleAssetId
    const map = frameMap(rawFrames)
    const layers = selectAuthoredLayers(manifest.layers, context.quality)
    const ids = new Set<string>()
    for (const layer of layers) {
      if (layer.kind === 'sprite') {
        if (layer.assetId === proceduralId) continue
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
    const textures = await Promise.all(pages.map(page => this.assetsLoader.texture(path(page.id), signal)))
    if (this.disposed || signal.aborted) throw new Error('Five-bomb preparation cancelled')
    const prepared: Prepared = { manifest, assets: { sprites: new Map(), sequences: new Map() }, frames: [], textures: [], generatedTexture: null }
    try {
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
      const generated = new Texture2D()
      generated.reset({ width: 64, height: 64, format: Texture2D.PixelFormat.RGBA8888, mipmapLevel: 1 })
      generated.setFilters(Texture2D.Filter.LINEAR, Texture2D.Filter.LINEAR)
      generated.uploadData(generateBomb05ParticleRGBA(recipe.particleSource))
      generated.addRef(); prepared.textures.push(generated); prepared.generatedTexture = generated
      const particleFrame = new SpriteFrame()
      particleFrame.texture = generated; particleFrame.packable = false
      particleFrame.addRef(); prepared.frames.push(particleFrame)
      const manifestParticles = layers.filter(layer => layer.kind === 'sprite' && layer.assetId === proceduralId)
      if (manifestParticles.length !== 14 || recipe.particles.some(p => !manifestParticles.some(l => l.id === p.id))) throw Error('Recipe / particle manifest mismatch')
      const sprites = new Map<string, SpriteFrame>(), sequences = new Map<string, readonly SpriteFrame[]>()
      layers.forEach(layer => {
        if (layer.kind === 'sprite') sprites.set(layer.assetId, layer.assetId === proceduralId ? particleFrame : byId.get(map.sprites[layer.assetId])!)
        if (layer.kind === 'sequence') sequences.set(layer.sequenceId, map.sequences[layer.sequenceId].map(id => byId.get(id)!))
      })
      prepared.assets = { sprites, sequences }
      return prepared
    } catch (error) { release(prepared); throw error }
  }
}

/** Prepare the renderer once before impact, then call this single synchronous entry. */
export function playBomb05(context: EffectRenderContext, renderer: Bomb05EffectRenderer): EffectHandle {
  return renderer.render(context)
}
