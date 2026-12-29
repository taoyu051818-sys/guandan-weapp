const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { createAuthoredHarness } = require('./support/authored-cocos-harness.cjs')
const root = path.resolve(__dirname, '..'), effects = path.join(root, 'assets/scripts/effects')
const raw = JSON.parse(fs.readFileSync(path.join(root, 'assets/game-assets/effects/straight-flush-v2/straight-flush-runtime-manifest.json')))
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

function playbackSnapshot (baseline) {
  const overrides = {}
  for (const file of ['AuthoredEffectRuntime.ts', 'AuthoredEffectManifestValidator.ts']) {
    if (baseline) overrides[path.join(effects, 'authored', file)] = fs.readFileSync(path.join(root, 'art-source/effect-performance/2026-10-14/before/authored', file), 'utf8')
  }
  const h = createAuthoredHarness(root, overrides), cc = h.cc
  const sprites = new Map(), sequences = new Map(), blendMaterials = new Map()
  for (const layer of raw.layers) {
    if (layer.kind === 'sprite') sprites.set(layer.assetId, new cc.SpriteFrame(layer.assetId))
    if (layer.kind === 'sequence') sequences.set(layer.sequenceId, Array.from({ length: 1 + Math.max(...layer.samples.map(s => s.sourceFrame ?? 0)) }, (_, i) => new cc.SpriteFrame(layer.sequenceId + ':' + i)))
    if (layer.blendMode !== 'normal') blendMaterials.set(layer.blendMode, new cc.SpriteFrame('material:' + layer.blendMode))
  }
  const counts = { position: 0, scale: 0, rotation: 0, opacity: 0, active: 0 }
  for (const [method, key] of [['setPosition', 'position'], ['setScale', 'scale'], ['setRotationFromEuler', 'rotation']]) {
    const original = cc.Node.prototype[method]
    cc.Node.prototype[method] = function (...args) { counts[key]++; return original.apply(this, args) }
  }
  const active = Object.getOwnPropertyDescriptor(cc.Node.prototype, 'active')
  Object.defineProperty(cc.Node.prototype, 'active', { ...active, set (v) { counts.active++; active.set.call(this, v) } })
  cc.UIOpacity = class extends cc.Component { constructor () { super(); this._opacity = 255 }; get opacity () { return this._opacity }; set opacity (v) { counts.opacity++; this._opacity = v } }
  const validator = h.pure('AuthoredEffectManifestValidator')
  const manifest = validator.parseAuthoredEffectManifest(raw)
  const context = h.context()
  const handle = h.runtime.playAuthoredEffect({ context, manifest, assets: { sprites, sequences, blendMaterials } })
  assert(handle.isActive, context.errors.join('\n'))
  const frames = []
  for (let i = 0; i < 120; i++) {
    const content = context.roots.topRoot.children[0].children[0]
    frames.push(content.children.map(n => [n.name, n.active, n.position.x, n.position.y, n.scale.x, n.scale.y, n.angle, n.getComponent(cc.UIOpacity).opacity, n.getComponent(cc.Sprite).spriteFrame?.id]))
    h.tick(1000 / 60)
  }
  assert.equal(handle.finishReason, 'completed', '2000ms duration must stay intact')
  assert.equal(context.nodePool.activeCount, 0)
  const start = performance.now()
  for (let i = 0; i < 100; i++) validator.parseAuthoredEffectManifest(manifest)
  const parse100Ms = performance.now() - start
  return { frames, counts, parse100Ms }
}

;(async () => {
  const before = playbackSnapshot(true), after = playbackSnapshot(false)
  assert.deepEqual(after.frames, before.frames, 'all 129 layers, 120 half-frame samples, blends/assets, positions and opacity remain unchanged')
  for (const field of ['rotation', 'opacity', 'active']) assert(after.counts[field] < before.counts[field] * .7, field + ' redundant writes reduced')
  const h = createAuthoredHarness(root), { parseAuthoredEffectManifest } = h.pure('AuthoredEffectManifestValidator')
  const input = structuredClone(raw), prepared = parseAuthoredEffectManifest(input)
  assert.notEqual(prepared, input)
  assert.equal(parseAuthoredEffectManifest(prepared), prepared, 'prepared immutable identity is reused')
  assert(Object.isFrozen(prepared.layers[0].samples[0].position))
  input.layers[0].samples[0].opacity = -1
  assert.throws(() => parseAuthoredEffectManifest(input), /opacity/, 'mutable input must never inherit a stale validation cache')
  assert(prepared.layers[0].samples[0].opacity >= 0)

  const load = file => h.load(path.join(effects, file + '.ts'))
  const { EffectHandle } = load('EffectHandle'), { EffectPlaybackCoordinator } = load('EffectPlaybackCoordinator')
  const flights = [], impacts = [], voices = [], resources = new Map(), reveals = []
  const coordinator = new EffectPlaybackCoordinator({
    isAvailable: () => true, withQuality: (_q, f) => f(), prepareFlight: async () => true,
    preparePlayImpact: (_p, e) => resources.get(e.actionIndex)?.promise ?? Promise.resolve(true),
    getFlight: () => ({ play: (_c, _s, _t, _d, arrive) => { const handle = new EffectHandle(); flights.push({ handle, arrive, index: _c[0].id }); return handle } }),
    renderPlayImpact: (_p, e) => { const handle = new EffectHandle(); impacts.push({ handle, index: e.actionIndex }); return handle },
    prepareContext: async () => true, renderContext: () => EffectHandle.completed(),
    playSound: () => {}, playActionVoice: a => voices.push(a), vibrate: () => {}, reportError: (_m, e) => { throw e },
  })
  const event = i => ({ action: { type: 'StraightFlush', cards: [{ id: i }] }, actionIndex: i, sourcePositions: [], targetWorldPosition: new h.cc.Vec3(), onFlightFinish: () => reveals.push(i) })
  const profile = { key: 'straight-flush-v2', flightMs: 260, haptic: 'none', sound: null }
  resources.set(0, deferred())
  const first = coordinator.play(event(0), 'full', profile)
  const second = coordinator.play(event(1), 'full', profile)
  await flush()
  assert.equal(flights.length, 1, 'a cold effect cannot queue a separately ready normal trigger')
  assert.equal(flights[0].index, 1); assert.equal(voices.length, 1)
  resources.get(0).resolve(true); await flush()
  assert.equal(flights.length, 2)
  for(const flight of flights){flight.arrive();flight.arrive();flight.handle.complete()}
  await flush();assert.equal(impacts.length,2);assert.deepEqual(reveals,[1,0])
  const third = coordinator.play(event(2), 'full', profile); await flush()
  assert.equal(flights.length, 3, 'normal triggers start while both prior impacts remain active')
  flights[2].arrive();flights[2].handle.complete();await flush()
  assert(first.isActive);assert(second.isActive);assert(third.isActive)
  assert.equal(impacts.length,3)
  let idle = false
  const observer = coordinator.whenIdle().then(() => { idle = true }); await flush()
  assert.equal(idle, false)
  const deal = deferred(), barrier = coordinator.waitForPresentation(deal.promise); deal.resolve(); await flush()
  assert(first.isActive,'a hand-deal presentation cannot cancel the playing effect')
  assert.equal(barrier.finishReason,'completed','already-running presentation is not queued behind impacts')
  for(const index of [1,2,0]) {
    const impact=impacts.find(x=>x.index===index);assert(impact.handle.isActive)
    impact.handle.complete();await flush()
    assert.equal([first,second,third][index].finishReason,'completed')
    for(const other of impacts.filter(x=>x.handle.isActive))assert.equal(other.handle.finishReason,null)
  }
  await observer;assert.equal(idle,true)
  assert.deepEqual(reveals,[1,0,2]);assert.equal(voices.length,3)
  const fourth = coordinator.play(event(3),'full',profile);await flush()
  coordinator.cancelAll('destroyed');flights[3].arrive();await flush()
  assert.equal(fourth.finishReason,'destroyed');assert.equal(impacts.length,3,'destruction cannot revive late effects')
  console.log(JSON.stringify({ verification: 'identical 129-layer output at 120 timeline samples; preload/immediate-overlap/full-tail/deal/destruction lifecycle passed', before: { writes: before.counts, parse100Ms: before.parse100Ms }, after: { writes: after.counts, parse100Ms: after.parse100Ms }, measurement: 'Node harness CPU/work counts; not phone FPS' }, null, 2))
})().catch(error => { console.error(error); process.exitCode = 1 })
