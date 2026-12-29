const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createAuthoredHarness } = require('./support/authored-cocos-harness.cjs')
const project = path.resolve(__dirname, '..'), effects = path.join(project, 'assets/scripts/effects')
const h = createAuthoredHarness(project), cc = h.cc
let cuts = 0, checks = 0
const ok = (name, fn) => { fn(); checks++; console.log('PASS', name) }
class Asset { refCount = 0; isValid = true; addRef () { this.refCount++; return this }; decRef () { this.refCount--; return this } }
class Texture2D extends Asset { constructor (width, height, file) { super(); Object.assign(this, { width, height, file }) } }
cc.Texture2D = Texture2D; cc.JsonAsset = class extends Asset {}
cc.Rect = class { constructor (x, y, width, height) { Object.assign(this, { x, y, width, height }) } }
cc.Size = class { constructor (width, height) { Object.assign(this, { width, height }) } }
cc.Vec2 = class { constructor (x, y) { Object.assign(this, { x, y }) } }
cc.SpriteFrame.prototype.reset = function (info) { this.info = info; cuts++ }
cc.SpriteFrame.prototype.destroy = function () { this.isValid = false }
const { FourBombEffectRenderer } = h.load(path.join(effects, 'FourBombEffectRenderer.ts'))
const { FOUR_BOMB_VFX, configureFourBombManifest } = h.load(path.join(effects, 'FourBombVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { COMMERCIAL_BOMB_EFFECT_KEYS, REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.Bomb, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/four-bomb-v2/four-bomb-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/four-bomb-v2/four-bomb-frame-map.json')))
const textures = new Map(), calls = []
const loader = {
  json: async resource => { calls.push(resource); return JSON.parse(fs.readFileSync(path.join(assetRoot, resource + '.json'))) },
  texture: async resource => {
    calls.push(resource)
    const page = map.pages.find(p => resource.endsWith(p.file.replace('.png', '/texture')))
    if (!page) throw new Error('Unknown texture')
    if (!textures.has(page.id)) textures.set(page.id, new Texture2D(...page.size, page.file))
    return textures.get(page.id)
  },
}
function context (quality = 'full') {
  const c = h.context(quality); c.profile = resolver.resolve(action(4), quality)
  c.assets = new EffectAssetCatalog(); c.targetWorldPosition = new cc.Vec3(-10, 63)
  c.event = { action: action(4) }; c.feedback = []
  c.services = { ...c.services, playSound: x => c.feedback.push(['sound', x]), vibrate: x => c.feedback.push(['haptic', x]),
    shake: x => { c.feedback.push(['shake', x]); return new EffectHandle() },
    reactTableCards: x => { c.feedback.push(['reaction', x.strength]); return new EffectHandle() }, notifyImpact: () => c.feedback.push(['impact']) }
  return c
}
const cleanup = c => { c.nodePool.clear(); c.roots.topRoot.destroy(); h.flush() }
function snapshot (c, f) {
  const root = c.roots.topRoot.children[0], content = root?.children[0]
  return { frame: f, layers: content?.children.map(n => {
    const sp = n.getComponent(cc.Sprite), ui = n.getComponent(cc.UITransform), info = sp?.spriteFrame?.info
    return { id: n.name, visible: n.activeInHierarchy, position: [n.position.x, n.position.y], scale: [n.scale.x, n.scale.y], rotation: n.angle, opacity: n.getComponent(cc.UIOpacity)?.opacity, size: [ui.width, ui.height], anchor: [ui.anchorX, ui.anchorY], frameInfo: info ? { rect: info.rect, originalSize: info.originalSize, offset: info.offset, file: info.texture.file } : null }
  }) ?? [] }
}
;(async () => {
  for (const [n, key] of [[4, 'four-bomb-v2'], [5, 'five-bomb-v7'], [6, 'six-bomb-fireball-v1'], [7, 'seven-bomb-v3-b75'], [8, 'bomb-large'], [10, 'bomb-large']]) ok(`Bomb ${n} -> ${key}`, () => assert.equal(resolver.resolve(action(n), 'full').key, key))
  ok('reduced V09 duration is not clamped to generic 420ms', () => assert.equal(resolver.resolve(action(4), 'reduced').durationMs, manifest.durationMs))
  const registry = new EffectRendererRegistry(h.load(path.join(effects, 'AuthoredEffectPolicy.ts')).APPROVED_PLAY_EFFECT_KEYS), renderer = new FourBombEffectRenderer({}, loader)
  registry.register('four-bomb-v2', renderer)
  ok('registry resolves four-bomb-v2', () => assert.equal(registry.resolve('four-bomb-v2'), renderer))
  for (const rejected of REJECTED_NON_COMMERCIAL_VFX.flatMap(r => r.effectKeys)) ok(`still rejects ${rejected}`, () => assert.throws(() => registry.register(rejected.replace('*', 'anything'), renderer)))
  ok('manifest validator', () => assert.equal(h.pure('AuthoredEffectManifestValidator').parseAuthoredEffectManifest(manifest).effectId, FOUR_BOMB_VFX.effectKey))
  const order = id => manifest.layers.find(l => l.id === id).order
  ok('TITLE > MOTE > MAIN EXPLOSION > all 6 SMOKE', () => {
    for (let i = 1; i <= 6; i++) assert(order('TITLE') > order(`LIGHT_MOTE_0${i}`) && order(`LIGHT_MOTE_0${i}`) > order('MAIN_EXPLOSION_HD') && order('MAIN_EXPLOSION_HD') > order(`SMOKE_0${i}`))
  })
  const c = context(), beforeNodes = h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare creates no nodes', () => assert.equal(h.nodes.size, beforeNodes))
  const cutCount = cuts, loadCount = calls.length
  await registry.prepare(c)
  ok('warm prepare reuses frames and textures', () => { assert.equal(cuts, cutCount); assert.equal(calls.length, loadCount) })
  const handle = registry.render(c), captured = [snapshot(c, 0)]
  for (let f = 1; f < 34; f++) { h.tick(1000 / 30); captured.push(snapshot(c, f)) }
  ok('F00 feedback once each with light strength', () => assert.deepEqual(c.feedback, [['sound', 'bomb'], ['haptic', 'medium'], ['shake', 'light'], ['reaction', 'light'], ['impact']]))
  ok('F33 all layers transparent/inactive', () => assert(captured[33].layers.every(l => !l.visible || l.opacity === 0)))
  h.tick(1000 / 30)
  ok('normal finish releases every runtime node', () => { assert.equal(handle.finishReason, 'completed'); assert.equal(c.nodePool.activeCount, 0); assert.equal(c.roots.topRoot.children.length, 0) })
  ok('render never slices frames', () => assert.equal(cuts, cutCount))
  if (process.env.FOUR_BOMB_DRAW_CAPTURE) fs.writeFileSync(process.env.FOUR_BOMB_DRAW_CAPTURE, JSON.stringify(captured, null, 2))
  for (const quality of ['full', 'reduced', 'off']) {
    const q = context(quality), rr = new FourBombEffectRenderer({}, loader), count = h.nodes.size
    await rr.prepare(q); const hh = rr.render(q)
    ok(`${quality} selected nodes`, () => assert.equal(q.nodePool.activeCount, quality === 'full' ? 18 : quality === 'reduced' ? 2 : 0))
    if (quality === 'off') ok('off no nodes/no renderer event', () => { assert.equal(h.nodes.size, count); assert.deepEqual(q.feedback, []) })
    hh.cancel('skipped'); const assigns = Array.from(h.nodes).map(n => n.getComponent(cc.Sprite)?.assignments ?? 0).reduce((a, b) => a + b, 0)
    h.tick(2000)
    ok(`${quality} cancel freezes frames and releases nodes/tweens`, () => { assert.equal(q.nodePool.activeCount, 0); assert.equal(h.tweens.size, 0); assert.equal(Array.from(h.nodes).map(n => n.getComponent(cc.Sprite)?.assignments ?? 0).reduce((a, b) => a + b, 0), assigns) })
    rr.dispose(); cleanup(q)
  }
  for (const rate of [0.9, 1, 1.1]) {
    const q = context(), rr = new FourBombEffectRenderer({ playbackRate: rate }, loader); await rr.prepare(q); const hh = rr.render(q)
    h.tick(manifest.durationMs / rate - 1)
    ok(`rate ${rate} holds before expected end`, () => assert(hh.isActive))
    h.tick(1.001); ok(`rate ${rate} completes at duration/rate`, () => assert.equal(hh.finishReason, 'completed'))
    rr.dispose(); cleanup(q)
  }
  const original = JSON.stringify(manifest), large = context(), enlarged = new FourBombEffectRenderer({ effectScale: 1.5 }, loader)
  await enlarged.prepare(large); const enlargedHandle = enlarged.render(large)
  ok('effectScale applies once at content root', () => assert.equal(large.roots.topRoot.children[0].children[0].scale.x, 1.5))
  ok('advanced adaptation and effectScale do not mutate manifest', () => { configureFourBombManifest(manifest, { advanced: { explosionScaleMultiplier: 1.2, smokeOpacityMultiplier: 0.5, moteOpacityMultiplier: 0.8 } }); assert.equal(JSON.stringify(manifest), original) })
  enlargedHandle.cancel(); enlarged.dispose(); cleanup(large)
  const waiting = context(), deferred = new FourBombEffectRenderer({}, { ...loader, json: (_path, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }) }) })
  const waitingPromise = deferred.prepare(waiting); deferred.dispose(); assert.equal(await waitingPromise, false)
  ok('dispose during preparation creates no visible node or feedback', () => { assert.equal(waiting.nodePool.activeCount, 0); assert.deepEqual(waiting.feedback, []) })
  // Real coordinator: cancel before queued render and retain card flight + off sound semantics.
  let flightCallback, flightHandle, renders = 0, sound = 0, vibrate = 0, readyResolve
  const deps = { isAvailable: () => true, getFlight: () => ({ play: (...args) => { flightCallback = args[4]; flightHandle = new EffectHandle(); return flightHandle } }), withQuality: (_q, fn) => fn(), prepareFlight: async () => true, preparePlayImpact: async () => true,
    renderPlayImpact: () => { renders++; sound++; vibrate++; return EffectHandle.completed() }, prepareContext: async () => true, renderContext: () => EffectHandle.completed(), playSound: () => sound++, playActionVoice: () => {}, vibrate: () => vibrate++, reportError: (_m, e) => { throw e } }
  const coordinator = new EffectPlaybackCoordinator(deps), event = { action: action(4), sourcePositions: [], targetWorldPosition: new cc.Vec3() }
  const ch = coordinator.play(event, 'full', resolver.resolve(action(4), 'full')); await new Promise(setImmediate)
  ok('four-bomb waits for real card arrival', () => { assert.equal(renders, 0); assert.equal(sound, 0); assert.equal(typeof flightCallback, 'function') })
  flightCallback(); flightCallback(); flightHandle.complete(); await ch.finished
  ok('coordinator does not duplicate F00 feedback or render', () => { assert.equal(renders, 1); assert.equal(sound, 1); assert.equal(vibrate, 1) })
  deps.preparePlayImpact = () => new Promise(resolve => { readyResolve = resolve })
  const cancelled = coordinator.play(event, 'full', resolver.resolve(action(4), 'full')); await new Promise(setImmediate); cancelled.cancel('skipped'); readyResolve(true); await new Promise(setImmediate)
  ok('cancel before render never triggers impact', () => { assert.equal(renders, 1); assert.equal(sound, 1) })
  const off = coordinator.play(event, 'off', resolver.resolve(action(4), 'off')); await off.finished
  ok('quality off retains existing semantic sound', () => { assert.equal(sound, 2); assert.equal(renders, 1) })
  registry.clear(); cleanup(c); cleanup(waiting)
  ok('private texture leases balanced without destroying global assets', () => { textures.forEach(t => { assert.equal(t.refCount, 0); assert(t.isValid) }) })
  for (const entry of new EffectAssetCatalog().list().filter(e => e.id.startsWith('four-bomb-v2.'))) ok(`audited file ${entry.id}`, () => {
    const bytes = fs.readFileSync(path.join(project, entry.source.path)); assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), entry.sha256)
  })
  console.log(`${checks} four-bomb regression checks passed`)
})().catch(error => { console.error(error); process.exitCode = 1 })
