const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { loadTs } = require('./support/load-typescript-module.cjs')
const root = path.resolve(__dirname, '..')
const source = name => path.join(root, 'assets/scripts/effects', `${name}.ts`)

class Vec3 {
  constructor (x = 0, y = 0, z = 0) { Object.assign(this, { x, y, z }) }
  clone () { return new Vec3(this.x, this.y, this.z) }
}
Vec3.ZERO = new Vec3(); Vec3.ONE = new Vec3(1, 1, 1)
class Vec2 { constructor (x = 0, y = 0) { Object.assign(this, { x, y }) } }
class Size { constructor (width, height) { Object.assign(this, { width, height }) } }
class Rect { constructor (x, y, width, height) { Object.assign(this, { x, y, width, height }) } }
class Component {
  isValid = true
  getComponent (type) { return this.node.getComponent(type) }
  addComponent (type) { return this.node.addComponent(type) }
}
class Node {
  constructor (name) { Object.assign(this, { name, children: [], components: [], position: new Vec3(), scale: Vec3.ONE.clone(), isValid: true, active: true, layer: 33554432 }) }
  set parent (value) { this._parent?.children.splice(this._parent.children.indexOf(this), 1); this._parent = value; if (value) value.children.push(this) }
  get parent () { return this._parent }
  get worldPosition () { const p = this.parent?.worldPosition ?? Vec3.ZERO; return new Vec3(p.x + this.position.x, p.y + this.position.y, p.z + this.position.z) }
  addComponent (type) { const c = new type(); c.node = this; this.components.push(c); c.onEnable?.(); return c }
  getComponent (type) { return this.components.find(c => c instanceof type) ?? null }
  setPosition (v) { this.position = v.clone() }
  setScale (v) { this.scale = v.clone() }
  setRotationFromEuler () {}
  setSiblingIndex (index) { const p = this.parent; if (p) { p.children.splice(p.children.indexOf(this), 1); p.children.splice(index, 0, this) } }
  destroy () { if (!this.isValid) return; this.components.forEach(c => c.onDestroy?.()); this.children.slice().forEach(c => c.destroy()); this.isValid = false; this.parent = null }
}
class UITransform extends Component {
  setContentSize (width, height) { Object.assign(this, { width, height }) }
  setAnchorPoint (x, y) { Object.assign(this, { anchorX: x, anchorY: y }) }
  convertToNodeSpaceAR (point) { const p = this.node.worldPosition; return new Vec3(point.x-p.x, point.y-p.y, point.z-p.z) }
}
class Sprite extends Component { static SizeMode = { CUSTOM: 0 } }
class SpriteFrame {
  reset (options) { Object.assign(this, options) }
  destroy () { this.destroyed = true }
}
class NodePool {
  nodes = []
  get () { return this.nodes.pop() }
  put (node) { node.parent = null; this.nodes.push(node) }
  size () { return this.nodes.length }
  clear () { this.nodes.splice(0).forEach(node => node.destroy()) }
}
class Emitter {
  listeners = []
  on (event, callback, owner) { this.listeners.push({ event, callback, owner }) }
  off (event, callback, owner) { this.listeners = this.listeners.filter(l => l.event !== event || l.callback !== callback || l.owner !== owner) }
  emit (event, value) { this.listeners.filter(l => l.event === event).forEach(l => l.callback.call(l.owner, value)) }
}
class JsonAsset {}
class Texture2D { refs = 0; addRef () { this.refs++; return this }; decRef () { this.refs--; assert.ok(this.refs >= 0) } }
const input = new Emitter(), game = new Emitter()
const cc = { Vec3, Vec2, Size, Rect, Component, Node, UITransform, Sprite, SpriteFrame, NodePool, JsonAsset, Texture2D, input, game,
  Input: { EventType: { TOUCH_START: 'touch' } }, Game: { EVENT_HIDE: 'hide', EVENT_SHOW: 'show' },
  Tween: { stopAllByTarget () {} }, _decorator: { ccclass: () => type => type } }
const PlayType = { TripleWithPair: 'TripleWithPair', Plate: 'Plate', Straight: 'Straight', StraightFlush: 'StraightFlush', Pass: 'Pass', Bomb: 'Bomb', Single: 'Single' }
const archived = loadTs(source('ArchivedPlayVisuals'), { '../core/generated': { PlayType } })
const policy = loadTs(source('AuthoredEffectPolicy'), { '../core/generated': { PlayType }, './ArchivedPlayVisuals': archived })
const handles = loadTs(source('EffectHandle'))
const { EffectHandle } = handles
const { TransientEffectNodePool } = loadTs(source('TransientEffectNodePool'), { cc })
const allocations = [], assetCalls = []
let missingPath = ''
function loadGameAsset (assetPath, type, callback) {
  assetCalls.push(assetPath)
  let settled = false
  const finish = (error, asset) => { if (!settled) { settled = true; callback(error, asset) } }
  queueMicrotask(() => {
    if (settled) return
    if (assetPath === missingPath) { finish(new Error('intentional missing atlas'), null); return }
    const nativePath = path.join(root, 'assets/game-assets', assetPath.replace(/\/texture$/, '') + (type === JsonAsset ? '.json' : '.png'))
    const bytes = fs.readFileSync(nativePath)
    const asset = type === JsonAsset ? Object.assign(new JsonAsset(), { json: JSON.parse(bytes) })
      : Object.assign(new Texture2D(), { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) })
    if (type === Texture2D) allocations.push(asset)
    finish(null, asset)
  })
  return () => finish(new Error('cancelled'), null)
}
const storeModule = loadTs(source('SequenceAtlasStore'), { cc, '../services/GameAssetLoader': { loadGameAsset } })
const playerModule = loadTs(source('SequenceFramePlayer'), { cc, './AuthoredEffectPolicy': policy })
const { SequenceFramePlayer } = playerModule
const rendererModule = loadTs(source('AuthoredPlayEffectRenderer'), {
  cc, './AuthoredEffectPolicy': policy, './EffectHandle': handles, './SequenceAtlasStore': storeModule, './SequenceFramePlayer': playerModule,
})
const tapModule = loadTs(source('TapFeedbackController'), {
  cc, './AuthoredEffectPolicy': policy, './EffectHandle': handles, './SequenceAtlasStore': storeModule,
  './SequenceFramePlayer': playerModule, './TransientEffectNodePool': { TransientEffectNodePool },
})
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

;(async () => {
  const report = JSON.parse(fs.readFileSync(path.join(root, 'art-source/authored-effects-compression.json')))
  assert.ok(report.savedPercent >= 25, 'lossless runtime assets must be smaller than raw delivery frames')
  assert.equal(report.groups.reduce((n, group) => n+group.frames, 0), 170)
  const straightReport = JSON.parse(fs.readFileSync(path.join(root, 'art-source/straight-v02-compression.json')))
  assert.equal(straightReport.groups.length, 1)
  assert.equal(straightReport.groups[0].group, 'straight')
  assert.equal(straightReport.groups[0].frames, 30)
  assert.ok(straightReport.runtimeBytes < straightReport.originalPngBytes)
  assert.ok(straightReport.groups[0].atlasDecodedRgbaBytes <= straightReport.groups[0].originalDecodedRgbaBytes * .1)
  for (const group of [...report.groups, ...straightReport.groups]) {
    const directory = path.join(root, 'assets/game-assets/effects/authored-v1', group.group)
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'sequence.json')))
    assert.equal(Object.values(manifest.sequences).reduce((n, seq) => n+seq.frames.length, 0), group.frames)
    let runtimeBytes = fs.statSync(path.join(directory, 'sequence.json')).size
    for (const page of manifest.pages) {
      const file = path.join(root, 'assets/game-assets', page.path.replace(/\/texture$/, '.png'))
      const bytes = fs.readFileSync(file); runtimeBytes += bytes.length
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), page.sha256)
      assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [page.width, page.height])
      assert.equal(bytes[25], 6, 'atlas must retain RGBA rather than baking a background')
      assert.ok(page.width <= 2048 && page.height <= 2048)
    }
    assert.equal(runtimeBytes, group.runtimeBytes)
  }
  for (const [count, duration] of [[36, 1.2], [30, 1], [13, 13/30]]) {
    for (let i = 0; i < count; i++) assert.equal(policy.sequenceFrameAt(i/30, 30, count), i)
    assert.equal(policy.sequenceFrameAt(duration-1e-6, 30, count), count-1)
    assert.equal(policy.sequenceFrameAt(duration, 30, count), null)
  }
  const platePlacement = policy.authoredPlacement('plate')
  assert.ok(Math.abs(platePlacement.x - (-22.28571166992192)) < 1e-6)
  assert.ok(Math.abs(platePlacement.y - 114.57142700195316) < 1e-6)
  assert.deepEqual(policy.authoredPlacement('triple-with-pair'), { scale: .5, x: 0, y: -24 })
  assert.deepEqual(policy.authoredPlacement('straight'), { scale: 1, x: 0, y: -44 })
  for (const [x, y, width, height] of [[0, 165, 1280, 720], [520, 65, 1280, 720], [-520, 65, 1280, 720], [0, 165, 640, 360]]) {
    const placement = policy.fitAuthoredPlacement('plate', x, y, width, height)
    assert.ok(Math.abs(placement.x)+960*placement.scale/2 <= width/2+1e-6)
    assert.ok(Math.abs(placement.y)+576*placement.scale/2 <= height/2+1e-6, 'opposite and side seats keep the full canvas on screen')
    const straight = policy.fitAuthoredPlacement('straight', x, y, width, height)
    assert.ok(Math.abs(straight.x)+512*straight.scale/2 <= width/2+1e-6)
    assert.ok(Math.abs(straight.y)+256*straight.scale/2 <= height/2+1e-6)
  }
  const { EffectRendererRegistry } = loadTs(source('EffectRendererRegistry'), { './EffectHandle': handles, './ArchivedPlayVisuals': archived })
  const registry = new EffectRendererRegistry(policy.APPROVED_PLAY_EFFECT_KEYS)
  for (const key of ['plate', 'triplewithpair', 'straight', 'flow:victory']) assert.throws(() => registry.register(key, { render: () => new EffectHandle() }))

  const store = new storeModule.SequenceAtlasStore()
  const pending = store.load('tap')
  assert.equal(store.load('tap'), pending, 'simultaneous consumers share one request')
  assert.equal(await pending, true)
  const sequence = store.get('tap', policy.TAP_SEQUENCE_ORDER[0])
  assert.equal(sequence.frames.length, 13); assert.equal(sequence.frames[0], null); assert.equal(sequence.frames[12], null)
  for (const frame of sequence.frames.filter(Boolean)) {
    assert.equal(frame.originalSize.width, 512); assert.equal(frame.originalSize.height, 512)
    assert.equal(frame.packable, false)
  }
  const node = new Node('player'), player = node.addComponent(SequenceFramePlayer)
  const handle = new EffectHandle(() => player.clear())
  player.play(sequence, handle)
  assert.equal(node.getComponent(Sprite).enabled, false, 'the first transparent frame retains its slot')
  player.update(1/30)
  assert.equal(node.getComponent(Sprite).spriteFrame, sequence.frames[1])
  assert.equal(node.getComponent(Sprite).trim, false, 'cropped cells use originalSize and offset')
  assert.deepEqual([node.getComponent(UITransform).width, node.getComponent(UITransform).height], [512, 512])
  player.update(11/30)
  assert.equal(node.getComponent(Sprite).enabled, false); assert.equal(handle.isActive, true)
  player.update(1/30)
  assert.equal(await handle.finished, 'completed')
  store.dispose(); assert.equal(allocations.every(t => t.refs === 0), true)
  const late = new storeModule.SequenceAtlasStore(), latePromise = late.load('plate')
  late.dispose(); assert.equal(await latePromise, false, 'destroying an owner cancels pending loads')
  missingPath = 'effects/authored-v1/plate/atlas-1/texture'
  const partial = new storeModule.SequenceAtlasStore()
  assert.equal(await partial.load('plate'), false)
  assert.equal(allocations.every(t => t.refs === 0), true, 'partial failures must not leak successful textures')
  missingPath = ''; assert.equal(await partial.load('plate'), true, 'optional loads can retry')
  partial.dispose()
  missingPath = 'effects/authored-v1/straight/atlas-1/texture'
  const straightRetry = new storeModule.SequenceAtlasStore()
  assert.equal(await straightRetry.load('straight'), false)
  assert.equal(allocations.every(t => t.refs === 0), true)
  missingPath = ''; assert.equal(await straightRetry.load('straight'), true)
  const straightSequence = straightRetry.get('straight', 'straight')
  assert.equal(straightSequence.frames.length, 30)
  assert.deepEqual(straightSequence.frames.map((frame, i) => frame ? -1 : i).filter(i => i >= 0), [0, 1, 29])
  straightRetry.dispose()

  const renderer = new rendererModule.AuthoredPlayEffectRenderer()
  const topRoot = new Node('top'); topRoot.addComponent(UITransform)
  const nodePool = new TransientEffectNodePool()
  let revealed = 0
  const context = { profile: policy.authoredPlayProfile(PlayType.Plate), quality: 'full', roots: { topRoot }, nodePool,
    targetWorldPosition: new Vec3(0, 86), event: { action: { type: PlayType.Plate }, onFlightFinish: () => revealed++ } }
  assert.equal(await renderer.prepare(context), true)
  const renderHandle = renderer.render(context)
  assert.equal(revealed, 1, 'real cards become visible before the decoration begins')
  const plateNode = topRoot.children[0], platePlayer = plateNode.getComponent(SequenceFramePlayer)
  assert.equal(plateNode.getComponent(Sprite).enabled, true, 'Plate F0 already contains the visible prop')
  assert.ok(Math.abs(plateNode.position.y - 200.57142700195316) < 1e-6)
  platePlayer.update(28/30)
  assert.equal(plateNode.getComponent(Sprite).enabled, false); assert.equal(renderHandle.isActive, true)
  platePlayer.update(2/30)
  assert.equal(await renderHandle.finished, 'completed'); assert.equal(nodePool.activeCount, 0)
  const cancelHandle = renderer.render(context); cancelHandle.cancel('recovery')
  assert.equal(nodePool.activeCount, 0, 'recovery releases visible sequence nodes')
  topRoot.setPosition(new Vec3(37, -21))
  const straightContext = { ...context, profile: policy.authoredPlayProfile(PlayType.Straight),
    targetWorldPosition: new Vec3(137, 65), event: { action: { type: PlayType.Straight }, onFlightFinish: () => revealed++ } }
  assert.equal(await renderer.prepare(straightContext), true)
  assert.equal(renderer.supports({ ...straightContext, event: { action: { type: PlayType.StraightFlush } } }), false, 'straight-flush must not reuse a straight animation')
  const straightHandle = renderer.render(straightContext)
  assert.equal(revealed, 3, 'cards are revealed even when a straight starts with transparent frames')
  const straightNode = topRoot.children[0], straightPlayer = straightNode.getComponent(SequenceFramePlayer)
  assert.deepEqual([straightNode.position.x, straightNode.position.y, straightNode.scale.x], [100, 42, 1], 'the animation follows the real card group through root coordinate conversion')
  assert.deepEqual([straightNode.getComponent(UITransform).width, straightNode.getComponent(UITransform).height], [512, 256])
  assert.equal(straightNode.getComponent(Sprite).enabled, false)
  straightPlayer.update(1/30); assert.equal(straightNode.getComponent(Sprite).enabled, false)
  straightPlayer.update(1/30); assert.equal(straightNode.getComponent(Sprite).enabled, true)
  assert.equal(straightNode.getComponent(Sprite).trim, false)
  straightPlayer.update(27/30); assert.equal(straightNode.getComponent(Sprite).enabled, false)
  assert.equal(straightHandle.isActive, true)
  straightPlayer.update(1/30); assert.equal(await straightHandle.finished, 'completed')
  assert.equal(nodePool.activeCount, 0)
  renderer.render(straightContext).cancel('recovery'); assert.equal(nodePool.activeCount, 0)
  assert.equal(await renderer.prepare({ ...straightContext, quality: 'off' }), false)
  assert.equal(renderer.render({ ...straightContext, quality: 'off' }).finishReason, 'unavailable')
  const backgroundHandle = renderer.render(context)
  game.emit('hide')
  assert.equal(await backgroundHandle.finished, 'skipped', 'backgrounding cancels a visible authored animation')
  assert.equal(renderer.render(context).finishReason, 'unavailable', 'a late prepared effect cannot start in the background')
  game.emit('show')
  renderer.dispose(); nodePool.clear()
  node.destroy()

  const scene = new Node('scene'); scene.setPosition(new Vec3(640, 360))
  const taps = scene.addComponent(tapModule.TapFeedbackController)
  let allowed = true
  taps.init(() => allowed); await flush()
  let swallowed = 0
  const event = { getUILocation: () => new Vec2(700, 400), stopPropagation: () => swallowed++ }
  for (let i = 0; i < 20; i++) input.emit('touch', event)
  assert.equal(taps.active.size, 8, 'rapid input has a fixed node budget')
  assert.equal(taps.pool.activeCount, 8); assert.equal(taps.next, 4, 'the eight-variant order wraps after every click')
  for (const tap of taps.root.children) assert.deepEqual([tap.position.x, tap.position.y], [60, 40], 'click feedback uses UI coordinates converted into the scene')
  assert.equal(swallowed, 0, 'decorative feedback never consumes input')
  game.emit('hide'); assert.equal(taps.active.size, 0)
  input.emit('touch', event); assert.equal(taps.active.size, 0)
  game.emit('show'); input.emit('touch', event); assert.equal(taps.active.size, 1)
  allowed = false; taps.update(); assert.equal(taps.active.size, 0)
  scene.destroy(); assert.equal(input.listeners.length, 0); assert.equal(game.listeners.length, 0)
  assert.equal(allocations.every(t => t.refs === 0), true, 'all atlas refs are balanced at final teardown')
  assert.equal(assetCalls.filter(p => p === 'effects/authored-v1/tap/sequence').length, 2, 'each store loads its tap manifest once')
  console.log('authored effect compression, positioning, playback, recovery and input lifecycle checks passed')
})().catch(error => { console.error(error); process.exitCode = 1 })
