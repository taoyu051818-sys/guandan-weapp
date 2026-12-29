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
const { StraightEffectRenderer } = h.load(path.join(effects, 'StraightEffectRenderer.ts'))
const { STRAIGHT_VFX, configureStraightManifest } = h.load(path.join(effects, 'StraightVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { COMMERCIAL_PLAY_EFFECT_KEYS, REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.Straight, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/straight-v2/straight-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/straight-v2/straight-frame-map.json')))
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
  ok('Straight maps to approved versioned key', () => assert.equal(resolver.resolve(action(5), 'full').key, 'straight-v2'))
  for (const type of ['Single','Pair','Triple','Rocket']) ok(`${type} unchanged`, () => assert.equal(resolver.resolve({...action(5),type:PlayType[type]},'full').key,'play-normal'))
  ok('Bomb 4 remains four-bomb-v2', () => assert.equal(resolver.resolve({...action(4),type:PlayType.Bomb},'full').key,'four-bomb-v2'))
  for (const quality of ['full','reduced']) ok(`${quality} ordinary semantics and actual duration`, () => {
    const q=resolver.resolve(action(5),quality); assert.equal(q.durationMs,1000); assert.equal(q.sound,null); assert.equal(q.shake,'none'); assert.equal(q.haptic,quality==='full'?'light':'none')
  })
  const registry = new EffectRendererRegistry(h.load(path.join(effects, 'AuthoredEffectPolicy.ts')).APPROVED_PLAY_EFFECT_KEYS), renderer = new StraightEffectRenderer({},loader)
  registry.register('straight-v2',renderer)
  ok('Tube maps to approved program effect',()=>assert.equal(resolver.resolve({...action(6),type:PlayType.Tube},'full').key,'tube-v2'))
  ok('new key registers',()=>assert.equal(registry.resolve('straight-v2'),renderer))
  for (const row of REJECTED_NON_COMMERCIAL_VFX) for(const key of row.effectKeys) ok(`old ${key} remains rejected`,()=>assert.throws(()=>registry.register(key.replace('*','victory'),renderer)))
  ok('manifest validates',()=>assert.equal(h.pure('AuthoredEffectManifestValidator').parseAuthoredEffectManifest(manifest).durationMs,1000))
  ok('target-local and no preview names',()=>{assert.equal(manifest.coordinateSpace,'impact-local');assert.equal(manifest.totalFrames,30);assert(!/table|cards|hand|hud|preview|avatar/i.test(JSON.stringify(manifest)))})
  ok('actual AEP painter order including chick internal occlusion',()=>assert.deepEqual([...manifest.layers].sort((a,b)=>a.order-b.order).map(l=>l.id),['CHICK_HAT','CHICK_BACK_WING','CHICK_BODY','CHICK_FRONT_WING','BACK_SWEEPS','TITLE_STRAIGHT','FRONT_SWEEPS']))
  ok('title independent sprite; chick four static parts',()=>{assert.equal(manifest.layers.find(l=>l.id==='TITLE_STRAIGHT').kind,'sprite');assert.equal(manifest.layers.filter(l=>l.id.startsWith('CHICK_')&&l.kind==='sprite').length,4);assert(!Object.keys(map.sequences).some(k=>/title|chick/.test(k)))})
  ok('AE pivots retained through uniform source downsample',()=>{const expected={CHICK_HAT:[730,455],CHICK_BACK_WING:[393,821],CHICK_BODY:[700,760],CHICK_FRONT_WING:[960,930]};for(const [id,v] of Object.entries(expected)){const l=manifest.layers.find(l=>l.id===id);assert(Math.abs(l.anchor[0]-v[0]/1254)<1e-10);assert(Math.abs(l.anchor[1]-(1-v[1]/1254))<1e-10)}})
  ok('F13 original title and body local offsets',()=>{const t=manifest.layers.find(l=>l.id==='TITLE_STRAIGHT').samples[13],b=manifest.layers.find(l=>l.id==='CHICK_BODY').samples[13];assert.deepEqual(t.position,[-10.5,-23]);assert.equal(b.position[0],-88);assert(Math.abs(b.position[1]+29.851850308636)<1e-9)})
  ok('advanced scales preserve body pivot and do not mutate master',()=>{const original=JSON.stringify(manifest),m=configureStraightManifest(manifest,{advanced:{chickScaleMultiplier:1.4,titleScaleMultiplier:.8}});for(const l of m.layers){const src=manifest.layers.find(x=>x.id===l.id);if(l.id==='CHICK_BODY')assert.deepEqual(l.samples[13].position,src.samples[13].position);if(l.kind==='sequence')assert.deepEqual(l,src)}assert.equal(JSON.stringify(manifest),original);assert.throws(()=>new StraightEffectRenderer({advanced:{chickScaleMultiplier:0}},loader))})
  ok('TripleWithPair still approved',()=>assert.equal(resolver.resolve({...action(5),type:PlayType.TripleWithPair},'full').key,'triple-with-pair-v2'))
  ok('only three audited transparent PNG textures; safe atlas settings',()=>{
    const folder=path.join(assetRoot,'effects/straight-v2'); assert(!fs.readdirSync(folder).some(n=>/table|cards|hand|hud|avatar|screenshot|mp4|mov|gif/i.test(n)))
    assert.equal(map.pages.length,3)
    for(const page of map.pages) { assert(page.size.every(n=>n<=2048)); const m=JSON.parse(fs.readFileSync(path.join(folder,page.file+'.meta'))); const tex=m.subMetas['6c48a'].userData; assert.equal(tex.minfilter,'linear'); assert.equal(tex.mipfilter,'none'); assert.equal(tex.wrapModeS,'clamp-to-edge'); assert.equal(m.userData.fixAlphaTransparencyArtifacts,false) }
  })
  const c=context(),before=h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare allocates no nodes',()=>assert.equal(h.nodes.size,before))
  const cutCount=cuts,loadCount=calls.length; await registry.prepare(c)
  ok('warm cache creates no new frames or loads',()=>{assert.equal(cuts,cutCount);assert.equal(calls.length,loadCount)})
  const handle=registry.render(c),captured=[snapshot(c,0)]
  for(let f=1;f<30;f++){h.tick(1000/30);captured.push(snapshot(c,f))}
  ok('F13 separate title/chick live in manifest painter order',()=>{assert.deepEqual(captured[13].layers.map(l=>l.id),[...manifest.layers].sort((a,b)=>a.order-b.order).map(l=>l.id));assert(captured[13].layers.filter(l=>l.id.startsWith('CHICK_')||l.id==='TITLE_STRAIGHT').every(l=>l.visible))})
  ok('F29 transparent and renderer adds no sound/shake/haptic',()=>{assert(captured[29].layers.every(l=>!l.visible||l.opacity===0));assert.deepEqual(c.feedback,[])})
  h.tick(1000/30)
  ok('complete releases nodes',()=>{assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0)})
  if(process.env.STRAIGHT_DRAW_CAPTURE)fs.writeFileSync(process.env.STRAIGHT_DRAW_CAPTURE,JSON.stringify(captured,null,2))
  for(const quality of ['full','reduced','off']) {
    const q=context(quality),rr=new StraightEffectRenderer({},loader),count=h.nodes.size
    await rr.prepare(q);const hh=rr.render(q);h.tick(10/30*1000)
    ok(`${quality} required core and node budget`,()=>{assert.equal(q.nodePool.activeCount,quality==='off'?0:quality==='full'?7:5);if(quality!=='off')assert(snapshot(q,10).layers.some(l=>l.id==='CHICK_BODY'&&l.visible));else assert.equal(h.nodes.size,count)})
    hh.cancel('skipped');h.tick(2000)
    ok(`${quality} cancel releases every visual and timer`,()=>{assert.equal(q.nodePool.activeCount,0);assert.equal(q.roots.topRoot.children.length,0);assert.equal(h.tweens.size,0)})
    rr.dispose();cleanup(q)
  }
  for(const rate of [.9,1,1.1]) {
    const q=context(),rr=new StraightEffectRenderer({playbackRate:rate},loader);await rr.prepare(q);const hh=rr.render(q)
    h.tick(1000/rate-1);ok(`rate ${rate} duration not truncated`,()=>assert(hh.isActive));h.tick(1.001);ok(`rate ${rate} finish at manifest/rate`,()=>assert.equal(hh.finishReason,'completed'));rr.dispose();cleanup(q)
  }
  for(const position of [[-10,63],[400,-125]]) {
    c.targetWorldPosition=new cc.Vec3(...position);const hh=renderer.render(c)
    ok(`actual target ${position} anchors whole effect`,()=>{const content=c.roots.topRoot.children[0].children[0];assert.equal(content.position.x,position[0]);assert.equal(content.position.y,position[1]);assert.equal(content.scale.x,1)})
    hh.cancel();h.flush()
  }
  const replayCuts=cuts
  for(let i=0;i<30;i++){const hh=renderer.render(c);h.tick(280);hh.cancel('replaced');h.flush()}
  ok('30 replays have no dirty state or per-render slicing',()=>{assert.equal(c.nodePool.activeCount,0);assert.equal(cuts,replayCuts);assert.deepEqual(c.feedback,[])})
  const large=context(),scaled=new StraightEffectRenderer({effectScale:1.5},loader);await scaled.prepare(large);const sh=scaled.render(large)
  ok('effectScale only at content root',()=>assert.equal(large.roots.topRoot.children[0].children[0].scale.x,1.5));sh.cancel();scaled.dispose();cleanup(large)
  const waiting=context(),delayed=new StraightEffectRenderer({}, {...loader,json:(_p,signal)=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')), {once:true}))})
  const pending=delayed.prepare(waiting);delayed.dispose();assert.equal(await pending,false)
  ok('dispose during load never renders',()=>assert.equal(waiting.nodePool.activeCount,0));cleanup(waiting)
  // Exercise the real production scheduler, including duplicate arrival and off voice.
  let flightCallback,flightHandle,renders=0,voices=0,sounds=0,vibrates=0
  const coordinator=new EffectPlaybackCoordinator({isAvailable:()=>true,getFlight:()=>({play:(...args)=>{flightCallback=args[4];flightHandle=new EffectHandle();return flightHandle}}),withQuality:(_q,fn)=>fn(),prepareFlight: async () => true, preparePlayImpact:async()=>true,renderPlayImpact:()=>{renders++;return EffectHandle.completed()},prepareContext:async()=>true,renderContext:()=>EffectHandle.completed(),playSound:()=>sounds++,playActionVoice:()=>voices++,vibrate:()=>vibrates++,reportError:(_m,e)=>{throw e}})
  const event={action:action(5),sourcePositions:[],targetWorldPosition:new cc.Vec3()},ch=coordinator.play(event,'full',resolver.resolve(action(5),'full'));await new Promise(setImmediate)
  ok('ordinary flight precedes effect and voice plays once',()=>{assert.equal(renders,0);assert.equal(voices,1)})
  flightCallback();flightCallback();flightHandle.complete();await ch.finished
  ok('duplicate arrival does not replay effect or ordinary haptic',()=>{assert.equal(renders,1);assert.equal(vibrates,1);assert.equal(sounds,0);assert.equal(voices,1)})
  await coordinator.play(event,'off',resolver.resolve(action(5),'off')).finished
  ok('off keeps announcement once and no visual/bomb audio',()=>{assert.equal(voices,2);assert.equal(renders,1);assert.equal(sounds,0)})
  registry.clear();cleanup(c)
  ok('texture ownership balanced',()=>textures.forEach(t=>{assert.equal(t.refCount,0);assert(t.isValid)}))
  for(const entry of new EffectAssetCatalog().list().filter(e=>e.id.startsWith('straight-v2.')))ok(`SHA-256 ${entry.id}`,()=>assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(project,entry.source.path))).digest('hex'),entry.sha256))
  console.log(`${checks} straight checks passed`)
})().catch(error=>{console.error(error);process.exitCode=1})
