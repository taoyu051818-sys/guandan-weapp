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
const { Bomb05EffectRenderer } = h.load(path.join(effects, 'Bomb05EffectRenderer.ts'))
const { BOMB05_VFX, configureBomb05Manifest } = h.load(path.join(effects, 'Bomb05VfxConfig.ts'))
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
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/five-bomb-v7/bomb05-recipe.json'))).timeline
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/five-bomb-v7/bomb05-frame-map.json')))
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
  const c = h.context(quality); c.profile = resolver.resolve(action(5), quality)
  c.assets = new EffectAssetCatalog(); c.targetWorldPosition = new cc.Vec3(-10, 63)
  c.event = { action: action(5) }; c.feedback = []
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
  const recipe=JSON.parse(fs.readFileSync(path.join(assetRoot,'effects/five-bomb-v7/bomb05-recipe.json')))
  const {parseBomb05Recipe}=h.load(path.join(effects,'Bomb05Recipe.ts'))
  parseBomb05Recipe(recipe)
  for(const invalid of [{...recipe,durationSeconds:NaN},{...recipe,durationSeconds:2},{...recipe,impactRingEnabled:true},{...recipe,extraParticlesEnabled:true}])assert.throws(()=>parseBomb05Recipe(invalid))
  assert.equal(manifest.layers.length,18);assert.equal(manifest.totalFrames,34);assert.equal(manifest.durationMs,34/30*1000)
  assert(!JSON.stringify(manifest).match(/IMPACT_RING|ELLIPSE|procedural-particle/))
  assert.equal(map.pages.filter(p=>p.shared).length,4)
  const smoke=manifest.layers.find(l=>l.id==='BOMB05_SMOKE'),title=manifest.layers.find(l=>l.id==='TITLE'),explosion=manifest.layers.find(l=>l.id==='MAIN_EXPLOSION_HD')
  assert.equal(smoke.startFrame,1);assert.equal(smoke.endFrame,25);assert.equal(smoke.samples[0].sourceFrame,6);assert.equal(smoke.samples[1].sourceFrame,8)
  assert.deepEqual(smoke.samples[0].position,[0,-40]);assert.deepEqual(smoke.samples[0].scale,[.27,.27]);assert.equal(smoke.samples[0].opacity,40.8)
  assert(manifest.layers.every(l=>l===smoke||l.order<smoke.order));assert.equal(explosion.endFrame,19);assert.equal(explosion.samples[0].scale[0],.315)
  assert.equal(title.samples[0].scale[0],1.1);assert(Math.abs(title.samples[1].scale[0]-.9130000305175779)<1e-9);assert.equal(title.samples[4].scale[0],1.1)
  for(const quality of ['full','reduced']) {
    const c=context(quality),r=new Bomb05EffectRenderer({effectScale:.65},loader);assert(await r.prepare(c));const handle=r.render(c)
    assert.equal(c.nodePool.activeCount,quality==='full'?18:3)
    const selected=manifest.layers.filter(l=>l.runtime&&l.enabledQualities.includes(quality)).sort((a,b)=>a.order-b.order)
    for(let f=0;f<34;f++) {
      if(f)h.tick(1000/30)
      const actual=snapshot(c,f);assert.deepEqual(actual.layers.map(l=>l.id),selected.map(l=>l.id))
      for(const l of selected) {
        const n=actual.layers.find(n=>n.id===l.id), sample=l.samples[Math.max(0,Math.min(l.samples.length-1,f-l.startFrame))]
        const visible=f>=l.startFrame&&f<l.endFrame&&sample.visible&&Math.round(sample.opacity)>0
        // Some opacity-zero nodes remain active, but they are not rendered visibly.
        assert.equal(n.visible&&n.opacity>0,visible,`${quality} ${f} ${l.id} visibility`)
        if(!visible)continue
        for(let axis=0;axis<2;axis++){assert(Math.abs(n.position[axis]-sample.position[axis])<1e-5);assert(Math.abs(n.scale[axis]-sample.scale[axis])<1e-5)}
        assert(Math.abs(n.rotation-sample.rotationDeg)<1e-5);assert.equal(n.opacity,Math.round(sample.opacity))
        if(l.kind==='sequence'){const info=map.frames[map.sequences[l.sequenceId][sample.sourceFrame]];assert.deepEqual(Object.values(n.frameInfo.rect),info.rect)}
      }
      if(f===0)assert(!actual.layers.find(n=>n.id==='BOMB05_SMOKE').visible)
      if(f===1)assert(actual.layers.find(n=>n.id==='BOMB05_SMOKE').visible)
    }
    assert(snapshot(c,33).layers.every(n=>!n.visible||n.opacity===0));h.tick(1000/30);assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0)
    assert.equal(c.feedback.filter(x=>x[0]==='sound').length,1);assert.equal(c.feedback.filter(x=>x[0]==='impact').length,1)
    assert.equal(c.feedback.filter(x=>x[0]==='shake').length,quality==='full'?1:0)
    const loads=calls.length,frames=cuts
    for(let i=0;i<30;i++){const handle=r.render(c);if(i%2)h.tick(manifest.durationMs);else{h.tick(40);handle.cancel('recovery')};assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0)}
    assert.equal(calls.length,loads);assert.equal(cuts,frames);r.dispose();cleanup(c)
    console.log('PASS V07',quality,'all 34 frames, smoke timing/order, no ring/extra particles, single feedback and 30 cleanups')
  }
  assert.equal(fs.existsSync(path.join(effects,'Bomb05ParticleSource.ts')),false)
  assert.equal(fs.existsSync(path.join(assetRoot,'effects/five-bomb-v3')),false)
  for(const texture of textures.values())assert.equal(texture.refCount,0)
  const c=context(),r=new Bomb05EffectRenderer({},loader);c.event.action.type=PlayType.Straight;assert.equal(await r.prepare(c),false);r.dispose();cleanup(c)
  console.log('PASS malformed recipes, warm cache, old resource retirement and five-card non-bomb rejection')
})().catch(e=>{console.error(e);process.exitCode=1})
