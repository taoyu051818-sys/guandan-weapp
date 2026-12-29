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
const { TubeEffectRenderer } = h.load(path.join(effects, 'TubeEffectRenderer.ts'))
const { TUBE_VFX, unusedConfiguration } = h.load(path.join(effects, 'TubeVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { APPROVED_PLAY_EFFECT_KEYS } = h.load(path.join(effects, 'AuthoredEffectPolicy.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.Tube, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/tube-v2/tube-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/tube-v2/tube-frame-map.json')))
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
  const c = h.context(quality); c.profile = resolver.resolve(action(6), quality)
  c.assets = new EffectAssetCatalog(); c.targetWorldPosition = new cc.Vec3(-10, 63)
  c.event = { action: action(6) }; c.feedback = []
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
  ok('Tube maps to approved versioned key', () => assert.equal(resolver.resolve(action(6), 'full').key, 'tube-v2'))
  for (const type of ['Single','Pair','Triple','Rocket']) ok(`${type} unchanged`, () => assert.equal(resolver.resolve({...action(6),type:PlayType[type]},'full').key,'play-normal'))
  for(const [type,key] of [['Straight','straight-v2'],['Plate','plate-v2'],['StraightFlush','straight-flush-v2']]) ok(`${type} mapping preserved`,()=>assert.equal(resolver.resolve({...action(6),type:PlayType[type]},'full').key,key))
  ok('TripleWithPair remains approved',()=>assert.equal(resolver.resolve({...action(5),type:PlayType.TripleWithPair},'full').key,'triple-with-pair-v2'))
  ok('Bomb 4 remains four-bomb-v2', () => assert.equal(resolver.resolve({...action(4),type:PlayType.Bomb},'full').key,'four-bomb-v2'))
  for (const quality of ['full','reduced']) ok(`${quality} ordinary semantics and actual duration`, () => {
    const q=resolver.resolve(action(6),quality); assert.equal(q.durationMs,1200); assert.equal(q.sound,null); assert.equal(q.shake,'none'); assert.equal(q.haptic,quality==='full'?'light':'none')
  })
  const registry = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS), renderer = new TubeEffectRenderer({},loader)
  registry.register('tube-v2',renderer)
  ok('new key registers',()=>assert.equal(registry.resolve('tube-v2'),renderer))
  for (const row of REJECTED_NON_COMMERCIAL_VFX) for(const key of row.effectKeys) ok(`old ${key} remains rejected`,()=>assert.throws(()=>registry.register(key.replace('*','victory'),renderer)))
  ok('manifest validates',()=>assert.equal(h.pure('AuthoredEffectManifestValidator').parseAuthoredEffectManifest(manifest).durationMs,1200))
  ok('target-local only; exact C placement; no preview labels',()=>{
    assert.equal(manifest.coordinateSpace,'impact-local'); assert.equal(manifest.totalFrames,36)
    assert(!/table|cards|hand|hud|preview|avatar/i.test(JSON.stringify(manifest)))
    for(const layer of manifest.layers) for(const sample of layer.samples) { assert.deepEqual(sample.position,[0,-24]); assert.deepEqual(sample.scale,[.5,.5]) }
  })
  ok('compositing and title phases never overlap',()=>{
    assert.deepEqual(manifest.layers.map(l=>l.id),['CENTER_FLOW_COMPOSITE','TITLE_HOLD']); assert.equal(manifest.layers[0].endFrame,20); assert.equal(manifest.layers[1].startFrame,20)
    assert.deepEqual(manifest.layers.map(l=>l.order),[0,1]); assert.equal(map.sequences['tube-v2.flow'].length,20)
  })
  ok('only two audited transparent PNG textures; safe atlas settings',()=>{
    const folder=path.join(assetRoot,'effects/tube-v2'); assert(!fs.readdirSync(folder).some(n=>/table|cards|hand|hud|avatar|screenshot|mp4|mov|gif/i.test(n)))
    assert.equal(map.pages.length,2)
    for(const page of map.pages) { assert(page.size.every(n=>n<=2048)); const m=JSON.parse(fs.readFileSync(path.join(folder,page.file+'.meta'))); const tex=m.subMetas['6c48a'].userData; assert.equal(tex.minfilter,'linear'); assert.equal(tex.mipfilter,'none'); assert.equal(tex.wrapModeS,'clamp-to-edge'); assert.equal(m.userData.fixAlphaTransparencyArtifacts,false) }
  })
  const c=context(),before=h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare allocates no nodes',()=>assert.equal(h.nodes.size,before))
  const cutCount=cuts,loadCount=calls.length; await registry.prepare(c)
  ok('warm cache creates no new frames or loads',()=>{assert.equal(cuts,cutCount);assert.equal(calls.length,loadCount)})
  const handle=registry.render(c),captured=[snapshot(c,0)]
  for(let f=1;f<36;f++){h.tick(1000/30);captured.push(snapshot(c,f))}
  ok('F10 retains core flow; F22 switches to original static title',()=>{assert.equal(captured[10].layers.filter(l=>l.visible).map(l=>l.id).join(),'CENTER_FLOW_COMPOSITE'); assert.equal(captured[22].layers.filter(l=>l.visible).map(l=>l.id).join(),'TITLE_HOLD')})
  ok('F35 transparent and renderer adds no sound/shake/haptic',()=>{assert(captured[35].layers.every(l=>!l.visible||l.opacity===0));assert.deepEqual(c.feedback,[])})
  h.tick(1000/30)
  ok('complete releases nodes',()=>{assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0)})
  if(process.env.TUBE_DRAW_CAPTURE)fs.writeFileSync(process.env.TUBE_DRAW_CAPTURE,JSON.stringify(captured,null,2))
  for(const quality of ['full','reduced','off']) {
    const q=context(quality),rr=new TubeEffectRenderer({},loader),count=h.nodes.size
    await rr.prepare(q);const hh=rr.render(q);h.tick(10/30*1000)
    ok(`${quality} required core and node budget`,()=>{assert.equal(q.nodePool.activeCount,quality==='off'?0:2);if(quality!=='off')assert(snapshot(q,10).layers.some(l=>l.id==='CENTER_FLOW_COMPOSITE'&&l.visible));else assert.equal(h.nodes.size,count)})
    hh.cancel('skipped');h.tick(2000)
    ok(`${quality} cancel releases every visual and timer`,()=>{assert.equal(q.nodePool.activeCount,0);assert.equal(q.roots.topRoot.children.length,0);assert.equal(h.tweens.size,0)})
    rr.dispose();cleanup(q)
  }
  for(const rate of [.9,1,1.1]) {
    const q=context(),rr=new TubeEffectRenderer({playbackRate:rate},loader);await rr.prepare(q);const hh=rr.render(q)
    h.tick(1200/rate-1);ok(`rate ${rate} duration not truncated`,()=>assert(hh.isActive));h.tick(1.001);ok(`rate ${rate} finish at manifest/rate`,()=>assert.equal(hh.finishReason,'completed'));rr.dispose();cleanup(q)
  }
  for(const position of [[-10,63],[400,-125]]) {
    c.targetWorldPosition=new cc.Vec3(...position);const hh=renderer.render(c)
    ok(`actual target ${position} anchors whole effect`,()=>{const content=c.roots.topRoot.children[0].children[0];assert.equal(content.position.x,position[0]);assert.equal(content.position.y,position[1]);assert.equal(content.scale.x,1)})
    hh.cancel();h.flush()
  }
  const replayCuts=cuts
  for(let i=0;i<30;i++){const hh=renderer.render(c);h.tick(280);hh.cancel('replaced');h.flush()}
  ok('30 replays have no dirty state or per-render slicing',()=>{assert.equal(c.nodePool.activeCount,0);assert.equal(cuts,replayCuts);assert.deepEqual(c.feedback,[])})
  const stress=[]; const stableNodes=h.nodes.size, stableLoads=calls.length, stableCuts=cuts
  for(let i=0;i<40;i++){
    const hh=renderer.render(c);h.tick(i<20?1200:280);if(i>=20)hh.cancel('replaced');h.flush()
    const row={cycle:i+1,mode:i<20?'complete':'interrupt',reason:hh.finishReason,activeNodes:c.nodePool.activeCount,topChildren:c.roots.topRoot.children.length,liveNodes:h.nodes.size,tweens:h.tweens.size,loads:calls.length,cuts}
    assert.equal(row.activeNodes,0);assert.equal(row.topChildren,0);assert.equal(row.liveNodes,stableNodes);assert.equal(row.tweens,0);assert.equal(row.loads,stableLoads);assert.equal(row.cuts,stableCuts);assert.equal(row.reason,i<20?'completed':'replaced');stress.push(row)
  }
  ok('20 complete + 20 interrupted cycles retain no roots/tweens/nodes or repeated loads/cuts',()=>assert.equal(stress.length,40))
  if(process.env.TUBE_STRESS_REPORT)fs.writeFileSync(process.env.TUBE_STRESS_REPORT,JSON.stringify({status:'PASS',cycles:stress},null,2))
  const large=context(),scaled=new TubeEffectRenderer({effectScale:1.5},loader);await scaled.prepare(large);const sh=scaled.render(large)
  ok('effectScale only at content root',()=>assert.equal(large.roots.topRoot.children[0].children[0].scale.x,1.5));sh.cancel();scaled.dispose();cleanup(large)
  const waiting=context(),delayed=new TubeEffectRenderer({}, {...loader,json:(_p,signal)=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')), {once:true}))})
  const pending=delayed.prepare(waiting);delayed.dispose();assert.equal(await pending,false)
  ok('dispose during load never renders',()=>assert.equal(waiting.nodePool.activeCount,0));cleanup(waiting)
  // Exercise the real production scheduler, including duplicate arrival and off voice.
  let flightCallback,flightHandle,renders=0,voices=0,sounds=0,vibrates=0
  const coordinator=new EffectPlaybackCoordinator({isAvailable:()=>true,getFlight:()=>({play:(...args)=>{flightCallback=args[4];flightHandle=new EffectHandle();return flightHandle}}),withQuality:(_q,fn)=>fn(),prepareFlight: async () => true, preparePlayImpact:async()=>true,renderPlayImpact:()=>{renders++;return EffectHandle.completed()},prepareContext:async()=>true,renderContext:()=>EffectHandle.completed(),playSound:()=>sounds++,playActionVoice:()=>voices++,vibrate:()=>vibrates++,reportError:(_m,e)=>{throw e}})
  const event={action:action(6),sourcePositions:[],targetWorldPosition:new cc.Vec3()},ch=coordinator.play(event,'full',resolver.resolve(action(6),'full'));await new Promise(setImmediate)
  ok('ordinary flight precedes effect and voice plays once',()=>{assert.equal(renders,0);assert.equal(voices,1)})
  flightCallback();flightCallback();flightHandle.complete();await ch.finished
  ok('duplicate arrival does not replay effect or ordinary haptic',()=>{assert.equal(renders,1);assert.equal(vibrates,1);assert.equal(sounds,0);assert.equal(voices,1)})
  await coordinator.play(event,'off',resolver.resolve(action(6),'off')).finished
  ok('off keeps announcement once and no visual/bomb audio',()=>{assert.equal(voices,2);assert.equal(renders,1);assert.equal(sounds,0)})
  registry.clear();cleanup(c)
  ok('texture ownership balanced',()=>textures.forEach(t=>{assert.equal(t.refCount,0);assert(t.isValid)}))
  for(const entry of new EffectAssetCatalog().list().filter(e=>e.id.startsWith('tube-v2.')))ok(`SHA-256 ${entry.id}`,()=>assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(project,entry.source.path))).digest('hex'),entry.sha256))
  console.log(`${checks} tube checks passed`)
})().catch(error=>{console.error(error);process.exitCode=1})
