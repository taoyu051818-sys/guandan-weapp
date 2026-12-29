const fs = require('node:fs')
const path = require('node:path')
const { loadTypeScript } = require('./typescript.cjs')

/** Explicit engine port: tests run real Runtime/Handle/Pool/Primitives/Adapter TypeScript. */
exports.createAuthoredHarness = function createAuthoredHarness (projectRoot, sourceOverrides = {}) {
  const nodes = new Set(), tweens = new Set(), stopped = []
  class Vec3 {
    constructor (x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z }
    clone () { return new Vec3(this.x, this.y, this.z) }
    static ZERO = new Vec3()
    static ONE = new Vec3(1, 1, 1)
    static add (out, a, b) { Object.assign(out, { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }); return out }
    static subtract (out, a, b) { Object.assign(out, { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }); return out }
  }
  class Component { enabled = true }
  class Node {
    constructor (name = '') {
      this.name = name; this.children = []; this.components = []; this.position = new Vec3(); this.scale = new Vec3(1, 1, 1)
      this.angle = 0; this.layer = 1; this.isValid = true; this.pendingDestroy = false; this._active = true; this._parent = null; nodes.add(this)
    }
    get parent () { return this._parent }
    set parent (parent) { this.removeFromParent(); this._parent = parent; if (parent) parent.children.push(this) }
    get active () { return this._active }
    set active (value) {
      const was = this.activeInHierarchy; this._active = value
      if (was && !this.activeInHierarchy) this.disableTree()
    }
    get activeInHierarchy () { return this._active && (!this.parent || this.parent.activeInHierarchy) }
    disableTree () { this.components.slice().forEach(c => c.onDisable?.()); this.children.slice().forEach(c => c.disableTree()) }
    removeFromParent () { if (this._parent) { const i = this._parent.children.indexOf(this); if (i >= 0) this._parent.children.splice(i, 1) }; this._parent = null }
    addComponent (Type) { const c = new Type(); c.node = this; this.components.push(c); return c }
    getComponent (Type) { return this.components.find(c => c instanceof Type) || null }
    setPosition (x, y, z = 0) { this.position = typeof x === 'number' ? new Vec3(x, y, z) : x.clone() }
    setScale (x, y, z = 1) { this.scale = typeof x === 'number' ? new Vec3(x, y, z) : x.clone() }
    setRotationFromEuler (_x, _y, z) { this.angle = z }
    setSiblingIndex (index) { if (!this.parent) return; const a = this.parent.children; a.splice(a.indexOf(this), 1); a.splice(index, 0, this) }
    localToWorld (p) {
      const r = this.angle * Math.PI / 180, x = p.x * this.scale.x, y = p.y * this.scale.y
      const result = new Vec3(x * Math.cos(r) - y * Math.sin(r) + this.position.x, x * Math.sin(r) + y * Math.cos(r) + this.position.y, p.z + this.position.z)
      return this.parent ? this.parent.localToWorld(result) : result
    }
    worldToLocal (p) {
      const q = this.parent ? this.parent.worldToLocal(p) : p
      const r = -this.angle * Math.PI / 180, x = q.x - this.position.x, y = q.y - this.position.y
      return new Vec3((x * Math.cos(r) - y * Math.sin(r)) / this.scale.x, (x * Math.sin(r) + y * Math.cos(r)) / this.scale.y, q.z - this.position.z)
    }
    get worldPosition () { return this.localToWorld(new Vec3()) }
    destroy () { this.pendingDestroy = true; return true }
    flushDestroy () {
      if (!this.isValid) return
      this.disableTree(); this.children.slice().forEach(c => c.flushDestroy()); this.components.slice().forEach(c => c.onDestroy?.())
      this.isValid = false; this.removeFromParent(); nodes.delete(this)
    }
  }
  class UITransform extends Component {
    width = 0; height = 0; anchorX = 0.5; anchorY = 0.5
    get contentSize () { return { width: this.width, height: this.height } }
    setContentSize (w, h) { this.width = w; this.height = h }
    setAnchorPoint (x, y) { this.anchorX = x; this.anchorY = y }
    convertToNodeSpaceAR (p) { return this.node.worldToLocal(p) }
    convertToWorldSpaceAR (p) { return this.node.localToWorld(p) }
  }
  class Sprite extends Component {
    static SizeMode = { CUSTOM: 0 }; static Type = { SIMPLE: 0 }
    _frame = null; assignments = 0
    get spriteFrame () { return this._frame }
    set spriteFrame (f) { this._frame = f; this.assignments++ }
  }
  class SpriteFrame { constructor (id = '') { this.id = id; this.isValid = true; this.refCount = 1 }; addRef () { this.refCount++; return this }; decRef () { this.refCount--; return this } }
  class Color { constructor (r, g, b, a) { Object.assign(this, { r, g, b, a }) } }
  class UIOpacity extends Component { opacity = 255 }
  class NodePool {
    nodes = []
    size () { return this.nodes.length }
    get () { return this.nodes.pop() || null }
    put (n) { n.removeFromParent(); this.nodes.push(n) }
    clear () { this.nodes.forEach(n => n.destroy()); this.nodes.length = 0 }
  }
  const Tween = { stopAllByTarget: target => { stopped.push(target); tweens.delete(target) } }
  const cc = { Node, Component, Vec3, Color, Sprite, SpriteFrame, UITransform, UIOpacity, NodePool, Tween, Label: class {},
    _decorator: { ccclass: () => Type => Type }, isValid: (object, strict) => Boolean(object?.isValid && (!strict || !object.pendingDestroy)) }
  const cache = new Map(), ts = loadTypeScript()
  function load (file) {
    file = path.resolve(file)
    if (!fs.existsSync(file) && file.endsWith('.ts')) file = path.join(file.slice(0, -3), 'index.ts')
    if (cache.has(file)) return cache.get(file)
    const output = ts.transpileModule(sourceOverrides[file] ?? fs.readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019, experimentalDecorators: true }, fileName: file,
    }).outputText
    const result = {}; cache.set(file, result)
    new Function('exports', 'require', output)(result, request => {
      if (request === 'cc') return cc
      if (!request.startsWith('.')) throw new Error(`Unexpected dependency: ${request}`)
      return load(path.resolve(path.dirname(file), request + '.ts'))
    })
    return result
  }
  const effectDir = path.join(projectRoot, 'assets/scripts/effects')
  const { TransientEffectNodePool } = load(path.join(effectDir, 'TransientEffectNodePool.ts'))
  const { LegacyCoordinateAdapter } = load(path.join(effectDir, 'LegacyCoordinateAdapter.ts'))
  function context (quality = 'full') {
    const parent = new Node('Parent'); parent.addComponent(UITransform).setContentSize(1280, 720)
    const errors = []
    return { quality, profile: { key: 'sample-only' }, roots: { topRoot: parent, flightRoot: parent, tableRoot: parent }, nodePool: new TransientEffectNodePool(), legacyCoordinates: new LegacyCoordinateAdapter(), services: { reportError: (key, error) => errors.push([key, String(error)]) }, errors }
  }
  return {
    cc, nodes, tweens, stopped, load, context,
    runtime: load(path.join(effectDir, 'authored/AuthoredEffectRuntime.ts')),
    pure: name => load(path.join(effectDir, 'authored', name + '.ts')),
    tick (ms) {
      for (const n of Array.from(nodes)) if (n.isValid && !n.pendingDestroy && n.activeInHierarchy) n.components.slice().forEach(c => { if (c.enabled) c.update?.(ms / 1000) })
      for (const n of Array.from(nodes)) if (n.pendingDestroy) n.flushDestroy()
    },
    flush () { for (const n of Array.from(nodes)) if (n.pendingDestroy) n.flushDestroy() },
  }
}
