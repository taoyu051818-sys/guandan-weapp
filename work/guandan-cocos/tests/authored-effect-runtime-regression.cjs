const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { createAuthoredHarness } = require('./support/authored-cocos-harness.cjs')
const root = path.resolve(__dirname, '..')
const tests = []
const test = (name, run) => tests.push({ name, run })
const copy = value => structuredClone(value)
const near = (a, b, epsilon = 1e-6) => assert.ok(Math.abs(a - b) <= epsilon, `${a} != ${b}`)
const h = createAuthoredHarness(root)
const sampler = h.pure('AuthoredEffectSampler')
const validator = h.pure('AuthoredEffectManifestValidator')
const { AuthoredSpriteSequencePlayer } = h.pure('AuthoredSpriteSequencePlayer')
const sourceSample = (x, sourceFrame = 0) => ({ position: [x, x * 2], scale: [1 + x, 1], rotationDeg: x * 720, opacity: x * 255, visible: true, sourceFrame })
const demo = () => ({ schemaVersion: 1, effectId: 'sample-test', designWidth: 1280, designHeight: 720, fps: 30, totalFrames: 4, durationMs: 4000 / 30, coordinateSpace: 'impact-local', events: [{ name: 'impact', frame: 1 }, { name: 'end', frame: 4 }], layers: [
  { id: 'seq', kind: 'sequence', sequenceId: 'mock.sequence', runtime: true, order: 20, enabledQualities: ['full', 'reduced'], contentSize: [64, 48], anchor: [0.2, 0.8], startFrame: 0, endFrame: 4, samples: [sourceSample(0, 0), sourceSample(0.3, 2), sourceSample(0.6, 2), sourceSample(1, 1)] },
  { id: 'static', kind: 'sprite', assetId: 'mock.sprite', runtime: true, order: 10, enabledQualities: ['full'], contentSize: [100, 40], anchor: [0.5, 0.25], startFrame: 0, endFrame: 4, samples: Array.from({ length: 4 }, (_, i) => ({ position: [0, 0], scale: [1, 1], rotationDeg: i * 30, opacity: 255 - i * 60, visible: true })) },
] })
function runPlayback ({ manifest = demo(), quality = 'full', options = {}, mutateAssets } = {}) {
  const engine = createAuthoredHarness(root), context = engine.context(quality)
  const frames = Array.from({ length: 3 }, (_, i) => new engine.cc.SpriteFrame(String(i)))
  const staticFrame = new engine.cc.SpriteFrame('static')
  const assets = { sprites: new Map([['mock.sprite', staticFrame]]), sequences: new Map([['mock.sequence', frames]]) }
  mutateAssets?.(assets, frames)
  const events = []
  const handle = engine.runtime.playAuthoredEffect({ context, manifest, assets, onEvent: name => events.push(name), ...options })
  const effectRoot = context.roots.topRoot.children[0]
  const content = effectRoot?.children[0]
  return { engine, context, frames, staticFrame, assets, events, handle, effectRoot, content }
}

test('frameToMs uses fractional milliseconds without 33ms truncation', () => { near(sampler.frameToMs(1, 30), 1000 / 30); near(sampler.frameToMs(30000, 30), 1000000) })
test('msToFrame roundtrip at fractional fps and long timelines', () => { for (const fps of [24, 29.97, 30, 60]) for (const f of [0, 1, 34, 100000]) near(sampler.msToFrame(sampler.frameToMs(f, fps), fps), f) })
test('playbackRate common semantics and finite validation', () => { near(sampler.applyPlaybackRate(1000, 0.9), 900); near(sampler.applyPlaybackRate(1000, 2), 2000); for (const rate of [0, -1, NaN, Infinity]) assert.throws(() => sampler.applyPlaybackRate(1, rate)); assert.throws(() => sampler.frameToMs(1, 0)) })
test('sampled position/scale/unwrapped rotation/opacity interpolation', () => {
  const result = sampler.sampleAuthoredLayer(demo().layers[0], 1000 / 60, 30, sampler.createAuthoredSampleState())
  near(result.x, 0.15); near(result.y, 0.3); near(result.scaleX, 1.15); near(result.rotationDeg, 108); assert.equal(result.opacity, 38)
})
test('visibility uses step hold and exclusive layer range', () => {
  const l = demo().layers[0]; l.samples[0].visible = false
  const out = sampler.createAuthoredSampleState()
  assert.equal(sampler.sampleAuthoredLayer(l, 1000 / 60, 30, out).visible, false)
  assert.equal(sampler.sampleAuthoredLayer(l, 1000 / 30, 30, out).visible, true)
  assert.equal(sampler.sampleAuthoredLayer(l, 4000 / 30, 30, out).visible, false)
  assert.equal(sampler.sampleAuthoredLayer(l, -1, 30, out).visible, false)
})
test('last sample holds for a whole final frame', () => { const l = demo().layers[0]; const s = sampler.sampleAuthoredLayer(l, 3999 / 30, 30, sampler.createAuthoredSampleState()); near(s.x, 1); assert.equal(s.visible, true) })
test('sourceFrame follows nonmonotonic remap without image interpolation', () => { const l = demo().layers[0]; const out = sampler.createAuthoredSampleState(); assert.deepEqual([0, 0.5, 1, 2, 3].map(f => sampler.sampleAuthoredLayer(l, sampler.frameToMs(f, 30), 30, out).sourceFrame), [0, 0, 2, 2, 1]) })
test('sourceFrame bounds, invalid input, empty and single sequences', () => { assert.equal(sampler.safeSourceFrame(99, 3), 2); assert.equal(sampler.safeSourceFrame(-1, 3), 0); assert.equal(sampler.safeSourceFrame(1.9, 3), 1); assert.equal(sampler.safeSourceFrame(0, 0), -1); assert.equal(sampler.safeSourceFrame(Infinity, 3), -1); assert.equal(sampler.safeSourceFrame(10, 1), 0) })
test('opacity clamp rejects nonfinite inputs', () => { assert.equal(sampler.clampOpacity(-5), 0); assert.equal(sampler.clampOpacity(260), 255); assert.throws(() => sampler.clampOpacity(NaN)) })
test('sample manifest is valid', () => assert.deepEqual(validator.validateAuthoredEffectManifest(demo()), []))
for (const [label, modify, field] of [
  ['unsupported schema', d => { d.schemaVersion = 3 }, 'schemaVersion'],
  ['empty effect ID', d => { d.effectId = '' }, 'effectId'],
  ['path asset ID', d => { d.layers[1].assetId = '/private/asset.png' }, 'assetId'],
  ['duplicate layer ID', d => { d.layers[1].id = 'seq' }, 'id'],
  ['invalid fps', d => { d.fps = 0 }, 'fps'],
  ['noninteger frame count', d => { d.totalFrames = 0.5 }, 'totalFrames'],
  ['duration mismatch', d => { d.durationMs = 120 }, 'durationMs'],
  ['missing samples', d => { d.layers[0].samples.pop() }, 'samples.length'],
  ['invalid end frame', d => { d.layers[0].endFrame = 5 }, 'endFrame'],
  ['missing sequence ID', d => { delete d.layers[0].sequenceId }, 'sequenceId'],
  ['missing sprite ID', d => { delete d.layers[1].assetId }, 'assetId'],
  ['negative opacity', d => { d.layers[0].samples[0].opacity = -1 }, 'opacity'],
  ['excess opacity', d => { d.layers[0].samples[0].opacity = 256 }, 'opacity'],
  ['NaN opacity', d => { d.layers[0].samples[0].opacity = NaN }, 'opacity'],
  ['infinite opacity', d => { d.layers[0].samples[0].opacity = Infinity }, 'opacity'],
  ['negative scale', d => { d.layers[0].samples[0].scale[0] = -1 }, 'scale'],
  ['infinite scale', d => { d.layers[0].samples[0].scale[1] = Infinity }, 'scale'],
  ['invalid rotation', d => { d.layers[0].samples[0].rotationDeg = NaN }, 'rotationDeg'],
  ['negative sourceFrame', d => { d.layers[0].samples[0].sourceFrame = -1 }, 'sourceFrame'],
  ['fractional sourceFrame', d => { d.layers[0].samples[0].sourceFrame = 0.5 }, 'sourceFrame'],
  ['duplicate event name', d => { d.events[1].name = 'impact' }, 'events'],
  ['invalid order', d => { d.layers[0].order = Infinity }, 'order'],
]) test(`validator rejects ${label} with locatable field`, () => { const d = demo(); modify(d); const errors = validator.validateAuthoredEffectManifest(d); assert.ok(errors.some(e => e.field.includes(field))); assert.throws(() => validator.parseAuthoredEffectManifest(d), /\[.* \/ .* \/ .*/ ) })
test('full/reduced/off filter runtime=false and keep stable painter order', () => {
  const layers = demo().layers
  assert.deepEqual(sampler.selectAuthoredLayers(layers, 'full').map(l => l.id), ['static', 'seq'])
  assert.deepEqual(sampler.selectAuthoredLayers(layers, 'reduced').map(l => l.id), ['seq'])
  assert.deepEqual(sampler.selectAuthoredLayers(layers, 'off'), [])
  layers[1].order = 20
  assert.deepEqual(sampler.selectAuthoredLayers(layers, 'full').map(l => l.id), ['seq', 'static'])
  layers[0].runtime = false
  assert.deepEqual(sampler.selectAuthoredLayers(layers, 'full').map(l => l.id), ['static'])
})
test('sequence player avoids duplicate SpriteFrame assignment and cancels references', () => {
  const sprite = new h.cc.Sprite(), frames = [new h.cc.SpriteFrame('0'), new h.cc.SpriteFrame('1'), new h.cc.SpriteFrame('2')]
  const p = new AuthoredSpriteSequencePlayer(sprite, frames)
  p.update(1000 / 30, demo().layers[0], 30, 1); p.update(2000 / 30, demo().layers[0], 30, 1)
  assert.equal(sprite.assignments, 1); assert.equal(sprite.spriteFrame, frames[2])
  p.update(50, demo().layers[0], 30, 2); assert.equal(sprite.spriteFrame, frames[1])
  p.cancel(); assert.equal(sprite.spriteFrame, null); assert.equal(p.setSourceFrame(0), false)
})
test('empty sequence player fails safely; single frame does not repeatedly assign', () => {
  const sprite = new h.cc.Sprite(); assert.equal(new AuthoredSpriteSequencePlayer(sprite, []).setSourceFrame(0), false)
  const p = new AuthoredSpriteSequencePlayer(sprite, [new h.cc.SpriteFrame()]); p.setSourceFrame(0); p.setSourceFrame(100); assert.equal(sprite.assignments, 1)
})
test('normal completion returns original EffectHandle and releases nodes/refs/tweens', async () => {
  const r = runPlayback(), { engine, context, effectRoot, handle } = r
  const handles = engine.load(path.join(root, 'assets/scripts/effects/EffectHandle.ts'))
  assert.ok(handle instanceof handles.EffectHandle)
  assert.deepEqual(r.content.children.map(n => n.name), ['static', 'seq'])
  assert.equal(context.nodePool.activeCount, 2); assert.equal(r.staticFrame.refCount, 2)
  const owned = [effectRoot, ...r.content.children, ...r.content.children.flatMap(n => n.components)]
  owned.forEach(target => engine.tweens.add(target))
  let finishes = 0; handle.onFinish(() => finishes++)
  engine.tick(1000)
  assert.equal(await handle.finished, 'completed'); assert.equal(finishes, 1)
  assert.deepEqual(r.events, ['impact', 'end']); assert.equal(context.nodePool.activeCount, 0)
  assert.equal(context.nodePool.pooledCount(), 2); assert.equal(effectRoot.isValid, false)
  assert.equal(context.roots.topRoot.children.length, 0); assert.equal(engine.tweens.size, 0)
  assert.equal(r.staticFrame.refCount, 1); assert.ok(r.frames.every(f => f.refCount === 1))
  assert.ok(Array.from(engine.nodes).filter(n => n.name !== 'Parent').every(n => !n.active && n.getComponent(engine.cc.Sprite).spriteFrame === null))
})
for (const reason of ['skipped', 'recovery', 'destroyed', 'replaced', 'quality-off']) test(`cancel ${reason} stops future updates/events and is idempotent`, async () => {
  const r = runPlayback(); const clock = r.effectRoot.components.find(c => c.playback)
  r.engine.tick(10); r.handle.cancel(reason); r.handle.cancel('failed'); const before = copy(r.events)
  clock.update(10); r.engine.tick(1000)
  assert.equal(await r.handle.finished, reason); assert.deepEqual(r.events, before); assert.equal(r.context.nodePool.activeCount, 0); assert.equal(r.effectRoot.isValid, false)
})
test('event zero and large time jumps fire each event exactly once in time order', () => {
  const manifest = demo(); manifest.events = [{ name: 'end', frame: 4 }, { name: 'zero', frame: 0 }, { name: 'impact', frame: 1 }]
  const r = runPlayback({ manifest }); assert.deepEqual(r.events, ['zero']); r.engine.tick(1000); r.engine.tick(1000); assert.deepEqual(r.events, ['zero', 'impact', 'end'])
})
test('event cancellation is reentrant and prevents even same-tick future events', () => {
  let handle; const events = []; const manifest = demo(); manifest.events = [{ name: 'first', frame: 1 }, { name: 'second', frame: 1 }]
  const r = runPlayback({ manifest, options: { onEvent: name => { events.push(name); handle.cancel('skipped') } } }); handle = r.handle
  r.engine.tick(1000); assert.deepEqual(events, ['first']); assert.equal(r.context.nodePool.activeCount, 0)
})
test('callback exceptions report once and fail with full cleanup', () => { const r = runPlayback({ options: { onEvent: () => { throw new Error('event fault') } } }); r.engine.tick(50); assert.equal(r.handle.finishReason, 'failed'); assert.equal(r.context.errors.length, 1); assert.equal(r.context.nodePool.activeCount, 0) })
test('external root destruction settles handle and returns live pooled nodes', () => { const r = runPlayback(); r.effectRoot.destroy(); r.engine.tick(1000); assert.equal(r.handle.finishReason, 'destroyed'); assert.equal(r.context.nodePool.activeCount, 0); assert.deepEqual(r.events, []); assert.equal(r.staticFrame.refCount, 1) })
test('parent deactivation cancels playback instead of leaving suspended work', () => { const r = runPlayback(); r.context.roots.topRoot.active = false; r.engine.flush(); assert.equal(r.handle.finishReason, 'destroyed'); assert.equal(r.context.nodePool.activeCount, 0) })
test('off allocates no roots, pooled nodes, refs, clocks or events', () => { const r = runPlayback({ quality: 'off' }); assert.equal(r.handle.finishReason, 'quality-off'); assert.equal(r.effectRoot, undefined); assert.equal(r.context.nodePool.pooledCount(), 0); assert.equal(r.frames[0].refCount, 1); assert.deepEqual(r.events, []) })
test('reduced preserves duration/event positions and skips disallowed assets', () => { const r = runPlayback({ quality: 'reduced', mutateAssets: a => a.sprites.clear() }); assert.equal(r.context.nodePool.activeCount, 1); r.engine.tick(34); assert.deepEqual(r.events, ['impact']); assert.equal(r.handle.isActive, true); r.engine.tick(100); assert.equal(r.handle.finishReason, 'completed') })
test('reduced with no visual layers remains cancellable and preserves event timing', () => { const manifest = demo(); manifest.layers.forEach(l => { l.enabledQualities = ['full'] }); const r = runPlayback({ manifest, quality: 'reduced' }); assert.equal(r.context.nodePool.activeCount, 0); r.engine.tick(34); assert.deepEqual(r.events, ['impact']); r.handle.cancel(); r.engine.tick(1000); assert.deepEqual(r.events, ['impact']) })
test('missing sprite fails before allocating nodes or triggering event zero', () => { const manifest = demo(); manifest.events[0].frame = 0; const r = runPlayback({ manifest, mutateAssets: a => a.sprites.clear() }); assert.equal(r.handle.finishReason, 'unavailable'); assert.equal(r.effectRoot, undefined); assert.deepEqual(r.events, []); assert.equal(r.frames[0].refCount, 1) })
test('empty sequence fails before allocation', () => { const r = runPlayback({ mutateAssets: a => a.sequences.set('mock.sequence', []) }); assert.equal(r.handle.finishReason, 'unavailable'); assert.equal(r.context.nodePool.activeCount, 0); assert.equal(r.effectRoot, undefined) })
test('out-of-range image index clamps and single-frame sequence plays', () => { const manifest = demo(); manifest.layers[0].samples.forEach(s => { s.sourceFrame = 999 }); const r = runPlayback({ manifest, mutateAssets: (a, f) => a.sequences.set('mock.sequence', [f[0]]) }); assert.equal(r.content.children[1].getComponent(r.engine.cc.Sprite).spriteFrame, r.frames[0]); r.handle.cancel() })
test('invalid manifest and invalid playback options fail without nodes', () => { for (const playbackRate of [0, -1, NaN, Infinity]) { const r = runPlayback({ options: { playbackRate } }); assert.equal(r.handle.finishReason, 'failed'); assert.equal(r.effectRoot, undefined) }; const manifest = demo(); manifest.schemaVersion = 999; assert.equal(runPlayback({ manifest }).handle.finishReason, 'failed') })
test('playbackRate scales duration and events together', () => { for (const rate of [0.9, 1, 2]) { const r = runPlayback({ options: { playbackRate: rate } }); r.engine.tick((1000 / 30 - 0.01) / rate); assert.deepEqual(r.events, []); r.engine.tick(0.02 / rate); assert.deepEqual(r.events, ['impact']); r.engine.tick((4000 / 30) / rate); assert.equal(r.handle.finishReason, 'completed') } })
test('effectScale applies once without mutating manifest', () => { const manifest = demo(); const before = copy(manifest); const r = runPlayback({ manifest, options: { effectScale: 2 } }); near(r.content.scale.x, 2); near(r.content.children[0].scale.x, 1); assert.deepEqual(manifest, before); r.handle.cancel() })
test('world impact maps once under translated, scaled, rotated effect parent', () => {
  const engine = createAuthoredHarness(root), context = engine.context(); const p = context.roots.topRoot
  p.setPosition(25, -17, 0); p.setScale(0.75, 0.75, 1); p.setRotationFromEuler(0, 0, 30); p.getComponent(engine.cc.UITransform).setContentSize(640, 360)
  context.targetWorldPosition = new engine.cc.Vec3(200, 150, 0)
  const f = new engine.cc.SpriteFrame(); const handle = engine.runtime.playAuthoredEffect({ context, manifest: demo(), assets: { sprites: new Map([['mock.sprite', f]]), sequences: new Map([['mock.sequence', [f]]]) }, effectScale: 1.5 })
  const content = p.children[0].children[0]; near(content.worldPosition.x, 200); near(content.worldPosition.y, 150); near(content.scale.x, 0.75)
  handle.cancel()
})
test('design-root uses top-left mapping exactly once and honors noncentral anchor', () => { const manifest = demo(); manifest.coordinateSpace = 'design-root'; manifest.layers[1].samples.forEach(s => { s.position = [640, 360] }); const r = runPlayback({ manifest }); const n = r.content.children[0]; near(n.position.x, 0); near(n.position.y, 0); assert.equal(n.getComponent(r.engine.cc.UITransform).anchorY, 0.25); assert.equal(n.getComponent(r.engine.cc.UITransform).width, 100); r.handle.cancel() })
test('continuous and concurrent plays never share dirty state or release each other refs', () => {
  const r = runPlayback(); const same = r.content.children[0]; same.getComponent(r.engine.cc.UIOpacity).opacity = 1
  const second = r.engine.runtime.playAuthoredEffect({ context: r.context, manifest: demo(), assets: r.assets })
  assert.equal(r.staticFrame.refCount, 3); r.handle.cancel(); assert.equal(r.staticFrame.refCount, 2); assert.equal(second.isActive, true)
  second.cancel(); assert.equal(r.staticFrame.refCount, 1)
  const third = r.engine.runtime.playAuthoredEffect({ context: r.context, manifest: demo(), assets: r.assets })
  const content = r.context.roots.topRoot.children[0].children[0]; assert.equal(content.children[0].getComponent(r.engine.cc.UIOpacity).opacity, 255)
  third.cancel(); r.engine.flush(); assert.equal(r.context.nodePool.activeCount, 0)
})
test('assets shared within a playback are retained once and input array mutation is isolated', () => {
  const r = runPlayback({ mutateAssets: (a, f) => a.sequences.set('mock.sequence', [f[0], f[0], f[0]]) })
  assert.equal(r.frames[0].refCount, 2); r.assets.sequences.get('mock.sequence')[0] = r.frames[2]
  r.engine.tick(34); assert.equal(r.content.children[1].getComponent(r.engine.cc.Sprite).spriteFrame, r.frames[0]); r.handle.cancel(); assert.equal(r.frames[0].refCount, 1)
})
test('real AE sample manifest plays all placeholder layers without entering the game', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/authored/SAMPLE_RUNTIME_MANIFEST.json'), 'utf8'))
  const r = runPlayback({ manifest, mutateAssets: (a, f) => a.sequences.set('mock.sequence', Array.from({ length: 9 }, (_, i) => f[i % 3])) })
  assert.deepEqual(r.content.children.map(n => n.name), ['fade', 'sequence', 'move', 'static'])
  const move = r.content.children.find(n => n.name === 'move'); const start = move.position.clone(); r.engine.tick(500)
  assert.notEqual(move.position.x, start.x); assert.deepEqual(r.events, ['impact']); r.engine.tick(1000); assert.equal(r.handle.finishReason, 'completed')
})

test('partial addRef failure rolls back previous refs before failing', () => {
  const engine = createAuthoredHarness(root), context = engine.context(), a = new engine.cc.SpriteFrame('a'), b = new engine.cc.SpriteFrame('b')
  b.addRef = () => { throw new Error('retain fault') }
  const handle = engine.runtime.playAuthoredEffect({ context, manifest: demo(), assets: { sprites: new Map([['mock.sprite', a]]), sequences: new Map([['mock.sequence', [a, b]]]) } })
  assert.equal(handle.finishReason, 'failed'); assert.equal(a.refCount, 1); assert.equal(context.roots.topRoot.children.length, 0)
})
test('one failed asset release is reported without preventing remaining releases', () => {
  const r = runPlayback(); r.frames[0].decRef = () => { throw new Error('release fault') }; r.handle.cancel()
  assert.equal(r.context.errors.length, 1); assert.equal(r.frames[1].refCount, 1); assert.equal(r.staticFrame.refCount, 1); assert.equal(r.context.nodePool.activeCount, 0)
})
test('noncentral parent pivot still puts design-root center at visual center', () => {
  const engine = createAuthoredHarness(root), context = engine.context(), manifest = demo(), f = new engine.cc.SpriteFrame()
  const p = context.roots.topRoot; p.getComponent(engine.cc.UITransform).setAnchorPoint(0, 0)
  manifest.coordinateSpace = 'design-root'; manifest.layers[1].samples.forEach(s => { s.position = [640, 360] })
  const handle = engine.runtime.playAuthoredEffect({ context, manifest, assets: { sprites: new Map([['mock.sprite', f]]), sequences: new Map([['mock.sequence', [f]]]) } })
  const n = p.children[0].children[0].children[0]; near(n.worldPosition.x, 640); near(n.worldPosition.y, 360); handle.cancel()
})

async function builderTests () {
  const { buildAuthoredEffectManifest: build } = await import(pathToFileURL(path.join(root, 'tools/manifest/build-authored-effect-manifest.mjs')).href)
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/authored/SAMPLE_RAW_AE_TIMELINE.json'), 'utf8'))
  const mapping = JSON.parse(fs.readFileSync(path.join(root, 'tools/manifest/sample.mapping.json'), 'utf8'))
  const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/authored/SAMPLE_RUNTIME_MANIFEST.json'), 'utf8'))
  test('builder reproduces validated manifest from actual AE export deterministically', () => { assert.deepEqual(build(raw, mapping), expected); assert.deepEqual(validator.validateAuthoredEffectManifest(expected), []); assert.equal(JSON.stringify(expected).includes('/Users/'), false) })
  test('builder converts opacity percent, positions and explicit nonlinear source map', () => { const m = build(raw, mapping); const s = m.layers.find(l => l.id === 'static'); assert.deepEqual(s.samples[0].position, [0, 0]); near(s.anchor[0], 12 / 64); near(s.anchor[1], 1 - 8 / 48); near(m.layers.find(l => l.id === 'fade').samples.at(-1).opacity, 255); assert.deepEqual(m.layers.find(l => l.id === 'sequence').samples.slice(0, 12).map(s => s.sourceFrame), [0, 2, 3, 5, 6, 8, 8, 8, 5, 3, 2, 0]) })
  test('builder bakes animated anchor and parent transforms into a fixed normalized pivot', () => { const m = build(raw, mapping); const layer = m.layers.find(l => l.id === 'move'); near(layer.samples[0].rotationDeg, -15); near(layer.samples[0].scale[0], 1); assert.ok(layer.samples[33].position[0] !== layer.samples[0].position[0]); near(layer.anchor[0], 0.5) })
  test('builder refuses filtered reference/guide layers and unsupported 3D', () => { const map = copy(mapping); map.layers[0].layerIndex = raw.layers.find(l => l.name === 'REFERENCE_TABLE').index; assert.throws(() => build(raw, map), /excluded/); const r = copy(raw); r.layers.find(l => l.name === 'Mock Move').threeDLayer = true; assert.throws(() => build(r, mapping), /unsupported/) })
  test('builder refuses shear introduced by a rotated child under nonuniform parent', () => { const r = copy(raw); r.layers.find(l => l.name === 'Mock Parent').samples.forEach(s => { s.scalePercent = [200, 100, 100] }); r.layers.find(l => l.name === 'Mock Move').samples.forEach(s => { s.rotationDeg = 45 }); assert.throws(() => build(r, mapping), /shear/) })
  test('builder reports missing parents, cycles and invalid sample count', () => { for (const modify of [r => { r.layers.find(l => l.name === 'Mock Move').parentIndex = 999 }, r => { const l = r.layers.find(l => l.name === 'Mock Parent'); l.parentIndex = l.index }, r => { r.layers.find(l => l.name === 'Mock Move').samples.pop() }]) { const r = copy(raw); modify(r); assert.throws(() => build(r, mapping)) } })
  test('builder rejects unknown raw versions, path IDs and sequence overflow', () => { const r = copy(raw); r.rawSchemaVersion = 2; assert.throws(() => build(r, mapping), /rawSchemaVersion/); const map = copy(mapping); map.effectId = '/Users/private'; assert.throws(() => build(raw, map), /effectId/); map.effectId = 'sample'; map.layers.find(l => l.kind === 'sequence').source.frameCount = 2; assert.throws(() => build(raw, map), /outside prepared sequence/) })
  test('builder refuses unknown source-time semantics and moving sources mapped to one sprite', () => {
    const r = copy(raw); r.layers.find(l => l.name === 'Mock Sequence').samples[0].sourceTimeMethod = 'unknown'; assert.throws(() => build(r, mapping), /source time unsupported/)
    const map = copy(mapping); const l = map.layers.find(l => l.kind === 'sequence'); l.kind = 'sprite'; l.assetId = 'mock.sprite'; assert.throws(() => build(raw, map), /precomp/)
  })
  test('builder respects explicit source clamp and design-root conversion', () => { const map = copy(mapping); const src = map.layers.find(l => l.kind === 'sequence').source; src.frameCount = 2; src.outOfRange = 'clamp'; map.coordinateSpace = 'design-root'; const m = build(raw, map); assert.deepEqual(m.layers.find(l => l.id === 'static').samples[0].position, [630, 297]); assert.equal(m.layers.find(l => l.kind === 'sequence').samples[5].sourceFrame, 1) })
}
;(async () => {
  await builderTests()
  let passed = 0
  for (const { name, run } of tests) { await run(); passed++; process.stdout.write(`PASS ${name}\n`) }
  process.stdout.write(`\n${passed}/${tests.length} authored effect regression checks passed\n`)
})().catch(error => { console.error(error); process.exitCode = 1 })
