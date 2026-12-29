const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { loadTs } = require('./support/load-typescript-module.cjs')
const root = path.resolve(__dirname, '..'), file = name => path.join(root, 'assets/scripts', name + '.ts')
class Events {
  listeners = []
  on(key, fn, owner) { this.listeners.push({ key, fn, owner }) }
  off(key, fn, owner) { this.listeners = this.listeners.filter(e => e.key !== key || e.fn !== fn || e.owner !== owner) }
  emit(key) { [...this.listeners].filter(e => e.key === key).forEach(e => e.fn.call(e.owner)) }
}
class Component {
  isValid = true
  getComponent(Type) { return this.node.getComponent(Type) }
  addComponent(Type) { return this.node.addComponent(Type) }
}
class Node {
  static EventType = { NODE_DESTROYED: 'destroyed' }
  constructor(name) { Object.assign(this, { name, children: [], components: [], isValid: true, active: true, layer: 1, scale: { x: 1 }, events: {} }) }
  set parent(value) { this.owner = value; value.children.push(this) }
  get parent() { return this.owner }
  setPosition(x, y, z) { this.position = typeof x === 'object' ? x : { x, y, z } }
  setSiblingIndex(index) { const a = this.parent.children; a.splice(a.indexOf(this), 1); a.splice(index, 0, this) }
  addComponent(Type) { const c = new Type(); c.node = this; this.components.push(c); c.onEnable?.(); return c }
  getComponent(Type) { return this.components.find(c => c instanceof Type) ?? null }
  on(key, fn) { this.events[key] = fn }
  destroy() { this.children.forEach(c => c.destroy()); this.components.forEach(c => { c.onDisable?.(); c.onDestroy?.(); c.isValid = false }); this.events.destroyed?.(); this.isValid = false }
}
class UITransform { setContentSize(width, height) { Object.assign(this, { width, height }) } setAnchorPoint(x, y) { this.anchor = { x, y } } }
class Sprite { static SizeMode = { CUSTOM: 1 }; isValid = true }
class SpriteFrame { reset(o) { Object.assign(this, o) } destroy() { this.destroyed = true } }
class Texture2D { refs = 0; addRef() { this.refs++; return this } decRef() { this.refs-- } }
class JsonAsset {}
class Rect { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height }) } }
class Size { constructor(width, height) { Object.assign(this, { width, height }) } }
class Vec2 { constructor(x, y) { Object.assign(this, { x, y }) } }
class Vec3 { constructor(x, y, z) { Object.assign(this, { x, y, z }) } }
class Color { constructor(r, g, b, a) { Object.assign(this, { r, g, b, a }) } }
const game = new Events(), cc = { Node, Component, UITransform, Sprite, SpriteFrame, Texture2D, JsonAsset, Rect, Size, Vec2, Vec3, Color,
  _decorator: { ccclass: () => Type => Type }, Game: { EVENT_HIDE: 'hide', EVENT_SHOW: 'show' }, game }
const requests = [], textures = []
let failure = '', holdLoads = false
const heldLoads = []
function loadGameAsset(assetPath, Type, callback) {
  requests.push(assetPath); let settled = false
  const finish = (error, asset) => { if (!settled) { settled = true; callback(error, asset) } }
  const complete = () => {
    if (settled) return
    if (assetPath === failure) { finish(new Error('intentional missing atlas'), null); return }
    const bytes = fs.readFileSync(path.join(root, 'assets/game-assets', assetPath.replace(/\/texture$/, '') + (Type === JsonAsset ? '.json' : '.png')))
    const asset = Type === JsonAsset ? Object.assign(new JsonAsset(), { json: JSON.parse(bytes) })
      : Object.assign(new Texture2D(), { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) })
    if (Type === Texture2D) textures.push(asset)
    finish(null, asset)
  }
  if (holdLoads) heldLoads.push(complete)
  else queueMicrotask(complete)
  return () => finish(new Error('cancelled'), null)
}
const storeModule = loadTs(file('effects/SequenceAtlasStore'), { cc, '../services/GameAssetLoader': { loadGameAsset } })
const shopModule = loadTs(file('ui/ShopEntryAnimation'), { cc, '../services/GameAssetLoader': { loadGameAsset }, '../effects/SequenceAtlasStore': storeModule })
const { SHOP_ENTRY_ANIMATION: P, attachShopEntryAnimation } = shopModule
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
function create() {
  const parent = new Node('ShopShortcut'); let allowed = true
  const options = { width: 56, height: 56, allowed: () => allowed, pressTarget: parent }
  attachShopEntryAnimation(parent, options)
  return { parent, options, node: parent.children[0], c: parent.children[0].getComponent(shopModule.ShopEntryAnimation), allow: v => { allowed = v } }
}
;(async () => {
  const report = JSON.parse(fs.readFileSync(path.join(root, 'art-source/shop-v10-compression.json')))
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'assets/game-assets/effects/authored-v1/shop-v10/sequence.json')))
  const sequence = manifest.sequences.shop
  assert.equal(sequence.frames.length, 90); assert.equal(sequence.fps, 30)
  assert.deepEqual([sequence.width, sequence.height], [256, 256])
  assert.equal(report.originalPngBytes, report.sources.reduce((n, f) => n + f.bytes, 0))
  assert.equal(report.sourceSize[0], 512); assert.match(report.resizing, /spatially lossy/)
  assert.ok(report.runtimeBytes < 3.3 * 1024 * 1024); assert.ok(report.savedPercent > 65)
  let bytes = fs.statSync(path.join(root, 'assets/game-assets/effects/authored-v1/shop-v10/sequence.json')).size
  for (const page of manifest.pages) {
    const data = fs.readFileSync(path.join(root, 'assets/game-assets', page.path.replace(/\/texture$/, '.png'))); bytes += data.length
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), page.sha256)
    assert.equal(data[25], 6, 'PNG remains true RGBA')
    assert.ok(page.width <= 2048 && page.height <= 2048)
  }
  const poster = fs.readFileSync(path.join(root, 'assets/game-assets/effects/authored-v1/shop-v10/poster.png')); bytes += poster.length
  assert.equal(crypto.createHash('sha256').update(poster).digest('hex'), report.posterSha256)
  assert.equal(bytes, report.runtimeBytes)
  const a = create(); a.allow(false); await flush(); a.c.update(.1)
  assert.equal(requests.length, 1, 'static/reduced modes load only a small first frame')
  assert.equal(a.parent.children.length, 1, 'only the approved animation owns the shop illustration')
  assert.equal(a.c.sprite.spriteFrame, a.c.poster); assert.equal(a.c.sprite.trim, false)
  assert.equal(a.node.layer, a.parent.layer); assert.equal(a.node.position.y, 11)
  // Union source alpha bounds, scaled to the original dock: art and caption do not overlap.
  const labelTop = -35 + 2 + 15.4 + 4
  assert.ok(11 - (475 / 512 - .5) * 56 > labelTop)
  assert.ok(11 + (.5 - 38 / 512) * 56 <= 35)
  a.allow(true); a.c.update(.01); a.c.update(.01); await flush(); a.c.update(0)
  assert.equal(a.c.sequence.frames.length, 90); assert.equal(requests.length, 3, 'poster, one manifest and one shared atlas')
  for (const frame of a.c.sequence.frames) { assert.equal(frame.originalSize.width, 256); assert.equal(frame.packable, false) }
  a.c.elapsed = 89 / 30; a.c.update(0)
  assert.equal(a.c.sprite.spriteFrame, a.c.sequence.frames[89])
  a.c.update(1 / 30); assert.equal(a.c.elapsed, 0); assert.equal(a.c.sprite.spriteFrame, a.c.poster)
  for (let cycle = 0; cycle < 10; cycle++) {
    for (let i = 1; i < 180; i++) { a.c.update(1 / 60); assert.equal(a.c.lastFrame, Math.floor(i / 2)) }
    a.c.update(1 / 60); assert.equal(a.c.lastFrame, 0, 'continuous 90-frame loop has no 91st slot or idle gap')
  }
  a.parent.scale.x = .95; a.c.update(.01); assert.equal(a.c.lastFrame, 0); a.parent.scale.x = 1
  a.c.preference = { matches: true }; a.c.update(.1); assert.equal(a.c.elapsed, 0); a.c.preference = null
  a.c.update(.1); game.emit('hide'); assert.equal(a.c.elapsed, 0); a.c.update(.1); assert.equal(a.c.elapsed, 0)
  game.emit('show'); a.c.update(.1); assert.equal(a.c.lastFrame, 3)
  for (const dt of [NaN, -1, 1]) { a.c.update(dt); assert.equal(a.c.elapsed, 0) }
  const ownedFrames = [a.c.poster, ...a.c.sequence.frames]; a.parent.destroy()
  assert.ok(ownedFrames.every(f => f.destroyed)); assert.equal(game.listeners.length, 0)
  failure = manifest.pages[0].path
  const b = create(); await flush(); b.c.update(.1); await flush()
  const requestCount = requests.length
  for (let i = 0; i < 100; i++) b.c.update(.1)
  assert.equal(requests.length, requestCount, 'an unavailable optional atlas cannot trigger a retry storm')
  assert.equal(b.c.sprite.spriteFrame, b.c.poster); b.parent.destroy(); failure = ''
  failure = P.posterPath
  const noPoster = create(); noPoster.allow(false); await flush(); noPoster.c.update(.1)
  assert.equal(noPoster.c.sprite.enabled, false, 'failed poster never brings back a different artwork version')
  noPoster.allow(true); noPoster.c.update(.1); await flush(); noPoster.c.update(0)
  assert.equal(noPoster.c.sprite.enabled, true, 'a ready approved atlas replaces a missing poster')
  assert.equal(noPoster.c.sprite.spriteFrame, noPoster.c.sequence.frames[0]); noPoster.parent.destroy(); failure = ''
  const late = create(); late.c.update(.1); late.parent.destroy(); await flush()
  assert.ok(textures.every(t => t.refs === 0), 'late/cancelled loads and teardown balance texture ownership')
  assert.equal(game.listeners.length, 0)
  // Rebuilt pages may coexist until Cocos flushes deferred destruction. Each
  // animation must own its clock; an old lifecycle callback cannot rewind it.
  const old = create(), replacement = create(); await flush()
  old.c.update(0); replacement.c.update(0); await flush(); replacement.c.update(.2)
  const playingFrame = replacement.c.sprite.spriteFrame
  old.c.onDisable(); old.parent.destroy()
  assert.equal(replacement.c.elapsed, .2)
  assert.equal(replacement.c.sprite.spriteFrame, playingFrame)
  const beforeAttach = requests.length
  attachShopEntryAnimation(replacement.parent, replacement.options)
  replacement.c.init(replacement.options)
  assert.equal(replacement.parent.children.length, 1, 'repeat attachment cannot create a competing player')
  assert.equal(requests.length, beforeAttach, 'repeat init cannot load another poster')
  replacement.parent.destroy()

  // Exercise the actual lobby integration with delayed resource completion,
  // navigation and reconstruction, not only an isolated animation component.
  const view = loadTs(file('ui/LobbyMenuView'), {
    cc, '../services/GameAssetLoader': { loadGameAsset }, './ShopEntryAnimation': shopModule,
    './StarGlint': { attachStarGlintSequence() { throw Error('legacy shop glint must not run') } },
    './LobbyStarGlintPolicy': { LOBBY_STAR_GLINT: {} },
    './ClassicEntryAnimation': {}, './FriendEntrySteam': {},
    './LobbyLayoutPolicy': { LOBBY_DESIGN: { shopFontSize: 15.4, shopOutline: 1.89 }, lobbyDockLabelY: () => -30 },
  })
  const links = [], page = new Node('page'), ui = { parent: page, outlinedLabel: () => ({}),
    makeInteractive: (node, action) => links.push({ node, action }) }
  const layout = { scale: 1, shop: { x: 0, y: 0, width: 70, height: 70 } }
  const requestStart = requests.length; let clicks = 0
  holdLoads = true
  view.renderLobbyShop(ui, layout, () => clicks++, { allowed: () => true })
  const first = page.children[0], firstPlayer = first.children[0].getComponent(shopModule.ShopEntryAnimation)
  assert.equal(first.children.length, 1, 'no legacy static art beneath the new animation')
  assert.equal(firstPlayer.sprite.enabled, false)
  firstPlayer.onDisable(); first.active = false
  view.renderLobbyShop(ui, layout, () => clicks++, { allowed: () => true })
  const current = page.children[1], currentPlayer = current.children[0].getComponent(shopModule.ShopEntryAnimation)
  holdLoads = false; heldLoads.splice(0).forEach(load => load()); await flush()
  currentPlayer.update(0); await flush(); currentPlayer.update(.2)
  first.destroy()
  assert.equal(currentPlayer.elapsed, .2, 'deferred old-page destroy does not rewind the current icon')
  assert.ok(requests.slice(requestStart).every(path => path.startsWith('effects/authored-v1/shop-v10/')), 'every loader uses the same approved artwork version')
  assert.equal(currentPlayer.sprite.spriteFrame, currentPlayer.sequence.frames[6])
  links[1].action(); assert.equal(clicks, 1)
  current.destroy()
  assert.ok(textures.every(t => t.refs === 0)); assert.equal(game.listeners.length, 0)
  const retirement = JSON.parse(fs.readFileSync(path.join(root,'art-source/retired-shop-fallback/2026-10-14/revision.json')))
  for (const entry of retirement.files) {
    const hash = name => crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')
    assert.equal(hash(entry.archive),entry.sha256); assert.equal(hash(entry.path),entry.currentSha256)
  }
  for (const entry of retirement.removed) {
    assert.ok(!fs.existsSync(path.join(root,entry.path)), 'retired shop file must not return')
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,entry.archive))).digest('hex'),entry.sha256)
  }
  const viewSource = fs.readFileSync(file('ui/LobbyMenuView'), 'utf8').split('export function renderLobbyShop')[1]
  assert.match(viewSource, /attachShopEntryAnimation/); assert.doesNotMatch(viewSource, /attachStarGlintSequence|lobbyArtwork|ShopChickArtwork|fallback/)
  assert.match(viewSource, /makeInteractive\(root, action, .95\)/, 'original shop action and press response retained')
  assert.match(viewSource, /lobbyLabel\(ui, '商城'/, 'original caption retained')
  assert.doesNotMatch(fs.readFileSync(file('ui/ShopEntryAnimation'), 'utf8'), /TOUCH_|BlockInputEvents|setInterval|setTimeout/)
  console.log(`Shop entry: one artwork version, deferred-page ownership and duplicate attachment protection, transparent 90-frame/30fps loop, caption fit, fallback, foreground, load cancellation and ${bytes} asset bytes passed`)
})().catch(error => { console.error(error); process.exitCode = 1 })
