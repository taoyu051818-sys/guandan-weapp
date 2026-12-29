import { JsonAsset, Rect, Size, SpriteFrame, Texture2D, Vec2 } from 'cc'
import type { Asset, Constructor } from 'cc'
import { loadGameAsset } from '../services/GameAssetLoader'
import type { AuthoredEffectGroup } from './AuthoredEffectPolicy'

type Cell = Readonly<{ page: number, rect: readonly number[], sourceRect: readonly number[] }>
type Sequence = Readonly<{ width: number, height: number, fps: number, frames: readonly (Cell | null)[] }>
type Manifest = Readonly<{ version: number, alpha: string,
  pages: readonly { path: string, width: number, height: number }[], sequences: Readonly<Record<string, Sequence>> }>
export type LoadedSequence = Readonly<{ width: number, height: number, fps: number, frames: readonly (SpriteFrame | null)[] }>
type LoadedGroup = { sequences: ReadonlyMap<string, LoadedSequence>, textures: Texture2D[], frames: SpriteFrame[] }

/** Owns shared, bounded atlas loads and every manually-created SpriteFrame. */
export class SequenceAtlasStore {
  private disposed = false
  private readonly ready = new Map<AuthoredEffectGroup, LoadedGroup>()
  private readonly pending = new Map<AuthoredEffectGroup, Promise<boolean>>()
  private readonly cancels = new Set<() => void>()

  public get (group: AuthoredEffectGroup, id: string): LoadedSequence | null { return this.ready.get(group)?.sequences.get(id) ?? null }

  public load (group: AuthoredEffectGroup): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    if (this.ready.has(group)) return Promise.resolve(true)
    const pending = this.pending.get(group)
    if (pending) return pending
    const request = this.loadGroup(group).catch(error => {
      if (!this.disposed) console.warn(`[authored-effects] Optional ${group} atlas unavailable`, error)
      return false
    }).finally(() => this.pending.delete(group))
    this.pending.set(group, request)
    return request
  }

  private async loadGroup (group: AuthoredEffectGroup): Promise<boolean> {
    const directory = group === 'shop' ? 'shop-v10' : group
    const json = await this.request(`effects/authored-v1/${directory}/sequence`, JsonAsset)
    if (this.disposed) return false
    const manifest = json.json as Manifest
    if (manifest.version !== 1 || manifest.alpha !== 'straight' || !manifest.pages.length) throw new Error('Invalid authored atlas manifest')
    // Await all requests even after one fails; no late success can leak a ref.
    const results = await Promise.all(manifest.pages.map(async page => {
      try { return await this.request(page.path, Texture2D) } catch { return null }
    }))
    if (this.disposed || results.some((texture, i) => !texture || texture.width !== manifest.pages[i].width || texture.height !== manifest.pages[i].height)) return false
    const textures = results as Texture2D[]
    textures.forEach(texture => texture.addRef())
    const frames: SpriteFrame[] = []
    try {
      const unique = new Map<string, SpriteFrame>()
      const sequences = new Map<string, LoadedSequence>()
      Object.entries(manifest.sequences).forEach(([id, sequence]) => {
        if (sequence.fps !== 30 || !sequence.frames.length) throw new Error('Invalid authored sequence timing')
        const timeline = sequence.frames.map(cell => {
          if (!cell) return null
          const key = `${sequence.width}:${sequence.height}:${JSON.stringify(cell)}`
          const cached = unique.get(key)
          if (cached) return cached
          const [x, y, width, height] = cell.rect
          const [sx, sy, sw, sh] = cell.sourceRect
          const texture = textures[cell.page]
          if (!texture || sw !== width || sh !== height || width <= 0 || height <= 0 || x < 0 || y < 0 ||
            x + width > texture.width || y + height > texture.height || sx < 0 || sy < 0 ||
            sx + width > sequence.width || sy + height > sequence.height) throw new Error('Invalid authored atlas rectangle')
          const frame = new SpriteFrame()
          frame.reset({ texture, rect: new Rect(x, y, width, height), originalSize: new Size(sequence.width, sequence.height),
            offset: new Vec2(sx + width / 2 - sequence.width / 2, sequence.height / 2 - sy - height / 2) })
          frame.packable = false
          frames.push(frame); unique.set(key, frame)
          return frame
        })
        sequences.set(id, { width: sequence.width, height: sequence.height, fps: sequence.fps, frames: timeline })
      })
      this.ready.set(group, { sequences, textures, frames })
      return true
    } catch (error) {
      frames.forEach(frame => frame.destroy()); textures.forEach(texture => texture.decRef())
      throw error
    }
  }

  private request<T extends Asset> (path: string, type: Constructor<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      let cancel = (): void => {}
      cancel = loadGameAsset(path, type, (error, asset) => {
        this.cancels.delete(cancel)
        if (error || !asset) reject(error ?? new Error(`Missing ${path}`))
        else resolve(asset)
      })
      this.cancels.add(cancel)
    })
  }

  public dispose (): void {
    this.disposed = true
    this.cancels.forEach(cancel => cancel()); this.cancels.clear()
    this.ready.forEach(group => {
      group.frames.forEach(frame => frame.destroy())
      group.textures.forEach(texture => texture.decRef())
    })
    this.ready.clear(); this.pending.clear()
  }
}
