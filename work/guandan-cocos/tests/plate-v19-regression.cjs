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
const { PlateEffectRenderer } = h.load(path.join(effects, 'PlateEffectRenderer.ts'))
const { PLATE_VFX, fitPlateScaleToViewport } = h.load(path.join(effects, 'PlateVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { APPROVED_PLAY_EFFECT_KEYS } = h.load(path.join(effects, 'AuthoredEffectPolicy.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.Plate, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/plate-v2/plate-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/plate-v2/plate-frame-map.json')))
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
  ok('Plate maps to approved versioned key', () => assert.equal(resolver.resolve(action(6), 'full').key, 'plate-v2'))
  for (const type of ['Single','Pair','Triple','Rocket']) ok(`${type} unchanged`, () => assert.equal(resolver.resolve({...action(6),type:PlayType[type]},'full').key,'play-normal'))
  ok('Bomb 4 remains four-bomb-v2', () => assert.equal(resolver.resolve({...action(4),type:PlayType.Bomb},'full').key,'four-bomb-v2'))
  for (const quality of ['full','reduced']) ok(`${quality} ordinary semantics and actual duration`, () => {
    const q=resolver.resolve(action(6),quality); assert.equal(q.durationMs,1000); assert.equal(q.sound,null); assert.equal(q.shake,'none'); assert.equal(q.haptic,quality==='full'?'light':'none')
  })
  const registry = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS), renderer = new PlateEffectRenderer({},loader)
  registry.register('plate-v2',renderer)
  ok('Tube maps to approved program effect',()=>assert.equal(resolver.resolve({...action(6),type:PlayType.Tube},'full').key,'tube-v2'))
  ok('new key registers',()=>assert.equal(registry.resolve('plate-v2'),renderer))
  for (const row of REJECTED_NON_COMMERCIAL_VFX) for(const key of row.effectKeys) ok(`old ${key} remains rejected`,()=>assert.throws(()=>registry.register(key.replace('*','victory'),renderer)))
  ok('manifest validates',()=>assert.equal(h.pure('AuthoredEffectManifestValidator').parseAuthoredEffectManifest(manifest).durationMs,1000))
  ok('target-local and no preview names',()=>{assert.equal(manifest.coordinateSpace,'impact-local');assert.equal(manifest.totalFrames,30);assert(!/table|cards|hand|hud|preview|avatar/i.test(JSON.stringify(manifest)))})
  ok('two poses keep corrected hammer baked into each source sprite',()=>{for(const id of ['CHICK_POSE_UP','CHICK_POSE_HIT'])assert.equal(manifest.layers.find(l=>l.id===id).kind,'sprite');assert(!Object.keys(map.sequences).some(k=>/pose|title_plate|steel_plate/.test(k)))})
  ok('plate and title are independent static sprites',()=>{for(const id of ['STEEL_PLATE','TITLE_PLATE'])assert.equal(manifest.layers.find(l=>l.id===id).kind,'sprite');const t=manifest.layers.find(l=>l.id==='TITLE_PLATE');assert.equal(map.pages.find(p=>p.id===map.frames[map.sprites[t.assetId]].page).file,'plate-title.png')})
  ok('pose source pivots retained',()=>{for(const [id,a,size] of [['CHICK_POSE_UP',[561,1205],[1122,1402]],['CHICK_POSE_HIT',[557,1107],[1158,1359]]]){const l=manifest.layers.find(l=>l.id===id);assert.deepEqual(l.contentSize,size);assert(Math.abs(l.anchor[0]-a[0]/size[0])<1e-12);assert(Math.abs(l.anchor[1]-(1-a[1]/size[1]))<1e-12)}})
  ok('F5..7 authored anticipation then F8 pose switch',()=>{const u=manifest.layers.find(l=>l.id==='CHICK_POSE_UP'),d=manifest.layers.find(l=>l.id==='CHICK_POSE_HIT');assert.deepEqual(u.samples.map((s,f)=>s.visible&&s.opacity>0?f:null).filter(x=>x!==null),[5,6,7]);assert(!d.samples[7].visible);assert(d.samples[8].visible);assert(!u.samples[8].visible)})
  ok('F8 impact is AE-derived once-only event',()=>assert.deepEqual(manifest.events,[{name:'hammer-impact',frame:8}]))
  ok('original foreground occlusion order retained',()=>{const o=id=>manifest.layers.find(l=>l.id===id).order;assert(o('BURST_BACK')<o('STEEL_PLATE'));assert(o('STEEL_PLATE')<o('CHICK_POSE_HIT'));assert(o('CHICK_POSE_HIT')<o('BURST_FOREGROUND'));assert(o('BURST_FOREGROUND')<o('RED_HOT_SLAG'));assert(o('RED_HOT_SLAG')<o('TITLE_PLATE'))})
  ok('defaults and absent unofficial feedback',()=>{assert.equal(PLATE_VFX.playbackRate,1);assert.equal(PLATE_VFX.effectScale,1);assert.equal(PLATE_VFX.impactSound,null);assert.equal(PLATE_VFX.cardReaction,'none');assert.throws(()=>new PlateEffectRenderer({playbackRate:0},loader))})
  ok('TripleWithPair still approved',()=>assert.equal(resolver.resolve({...action(6),type:PlayType.TripleWithPair},'full').key,'triple-with-pair-v2'))
  ok('four audited transparent PNG textures; safe atlas settings',()=>{
    const folder=path.join(assetRoot,'effects/plate-v2'); assert(!fs.readdirSync(folder).some(n=>/table|cards|hand|hud|avatar|screenshot|mp4|mov|gif/i.test(n)))
    assert.equal(map.pages.length,4)
    for(const page of map.pages) { assert(page.size.every(n=>n<=2048)); const m=JSON.parse(fs.readFileSync(path.join(folder,page.file+'.meta'))); const tex=m.subMetas['6c48a'].userData; assert.equal(tex.minfilter,'linear'); assert.equal(tex.mipfilter,'none'); assert.equal(tex.wrapModeS,'clamp-to-edge'); assert.equal(m.userData.fixAlphaTransparencyArtifacts,false) }
  })
  const c=context(),before=h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare allocates no nodes',()=>assert.equal(h.nodes.size,before))
  const cutCount=cuts,loadCount=calls.length; await registry.prepare(c)
  ok('warm cache creates no new frames or loads',()=>{assert.equal(cuts,cutCount);assert.equal(calls.length,loadCount)})
  const handle=registry.render(c),captured=[snapshot(c,0)];assert.deepEqual(c.feedback,[])
  for(let f=1;f<30;f++){h.tick(1000/30);captured.push(snapshot(c,f))}
  ok('sampled painter order reaches actual nodes',()=>assert.deepEqual(captured[13].layers.map(l=>l.id),[...manifest.layers].sort((a,b)=>a.order-b.order).map(l=>l.id)))
  ok('F29 transparent; only one light haptic and no sound/shake/card reaction',()=>{assert(captured[29].layers.every(l=>!l.visible||l.opacity===0));assert.deepEqual(c.feedback,[['haptic','light']])})
  h.tick(1000/30)
  ok('complete releases nodes',()=>{assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0)})
  if(process.env.PLATE_DRAW_CAPTURE)fs.writeFileSync(process.env.PLATE_DRAW_CAPTURE,JSON.stringify(captured,null,2))
  for(const quality of ['full','reduced','off']) {
    const q=context(quality),rr=new PlateEffectRenderer({},loader),count=h.nodes.size
    await rr.prepare(q);const hh=rr.render(q);h.tick(10/30*1000)
    ok(`${quality} required core and node budget`,()=>{assert.equal(q.nodePool.activeCount,quality==='off'?0:quality==='full'?19:12);if(quality!=='off')assert(snapshot(q,10).layers.some(l=>l.id==='CHICK_POSE_HIT'&&l.visible));else assert.equal(h.nodes.size,count)})
    hh.cancel('skipped');h.tick(2000)
    ok(`${quality} cancel releases every visual and timer`,()=>{assert.equal(q.nodePool.activeCount,0);assert.equal(q.roots.topRoot.children.length,0);assert.equal(h.tweens.size,0)})
    rr.dispose();cleanup(q)
  }
  for(const rate of [.9,1,1.1]) {
    const q=context(),rr=new PlateEffectRenderer({playbackRate:rate},loader);await rr.prepare(q);const hh=rr.render(q)
    h.tick(1000/rate-1);ok(`rate ${rate} duration not truncated`,()=>assert(hh.isActive));h.tick(1.001);ok(`rate ${rate} finish at manifest/rate`,()=>assert.equal(hh.finishReason,'completed'));rr.dispose();cleanup(q)
  }
  for(const position of [[-10,63],[400,-125]]) {
    c.targetWorldPosition=new cc.Vec3(...position);const hh=renderer.render(c)
    ok(`actual target ${position} anchors whole effect`,()=>{const content=c.roots.topRoot.children[0].children[0];assert.equal(content.position.x,position[0]);assert.equal(content.position.y,position[1]);assert.equal(content.scale.x,1)})
    hh.cancel();h.flush()
  }
  c.feedback.length=0;const replayCuts=cuts
  for(let i=0;i<30;i++){const hh=renderer.render(c);h.tick(280);hh.cancel('replaced');h.flush()}
  ok('30 replays have no dirty state or per-render slicing',()=>{assert.equal(c.nodePool.activeCount,0);assert.equal(cuts,replayCuts);assert.equal(c.feedback.length,30);assert(c.feedback.every(x=>x[0]==='haptic'&&x[1]==='light'))})
  const large=context();large.targetWorldPosition=new cc.Vec3(-10,-125);const scaled=new PlateEffectRenderer({effectScale:1.5},loader);await scaled.prepare(large);const sh=scaled.render(large)
  ok('effectScale only at content root',()=>assert.equal(large.roots.topRoot.children[0].children[0].scale.x,1.5));sh.cancel();scaled.dispose();cleanup(large)
  ok('viewport fit keeps self and side seats at authored scale',()=>{for(const [x,y] of [[0,86],[-379.2,57.2],[379.2,57.2]])assert.equal(fitPlateScaleToViewport(1,1,x,y,1280,720),1)})
  ok('upper seat fits all sampled art without moving target',()=>{const f=fitPlateScaleToViewport(1,1,0,165,1280,720);assert(f>0&&f<1);assert(165+272*f<=360+1e-9)})
  const upper=context(),upperRenderer=new PlateEffectRenderer({},loader);upper.targetWorldPosition=new cc.Vec3(0,165);await upperRenderer.prepare(upper);const uh=upperRenderer.render(upper);const uc=upper.roots.topRoot.children[0].children[0];ok('renderer delegates one uniform viewport scale to shared runtime',()=>{assert.equal(uc.position.y,165);assert.equal(uc.scale.x,195/272);assert.equal(uc.scale.y,195/272)});uh.cancel();upperRenderer.dispose();cleanup(upper)
  const waiting=context(),delayed=new PlateEffectRenderer({}, {...loader,json:(_p,signal)=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')), {once:true}))})
  const pending=delayed.prepare(waiting);delayed.dispose();assert.equal(await pending,false)
  ok('dispose during load never renders',()=>assert.equal(waiting.nodePool.activeCount,0));cleanup(waiting)
  // Exercise the real production scheduler, including duplicate arrival and off voice.
  let flightCallback,flightHandle,renders=0,voices=0,sounds=0,vibrates=0
  const coordinator=new EffectPlaybackCoordinator({isAvailable:()=>true,getFlight:()=>({play:(...args)=>{flightCallback=args[4];flightHandle=new EffectHandle();return flightHandle}}),withQuality:(_q,fn)=>fn(),prepareFlight: async () => true, preparePlayImpact:async()=>true,renderPlayImpact:()=>{renders++;return EffectHandle.completed()},prepareContext:async()=>true,renderContext:()=>EffectHandle.completed(),playSound:()=>sounds++,playActionVoice:()=>voices++,vibrate:()=>vibrates++,reportError:(_m,e)=>{throw e}})
  const event={action:action(6),sourcePositions:[],targetWorldPosition:new cc.Vec3()},ch=coordinator.play(event,'full',resolver.resolve(action(6),'full'));await new Promise(setImmediate)
  ok('ordinary flight precedes effect and voice plays once',()=>{assert.equal(renders,0);assert.equal(voices,1)})
  flightCallback();flightCallback();flightHandle.complete();await ch.finished
  ok('duplicate arrival does not replay effect or ordinary haptic',()=>{assert.equal(renders,1);assert.equal(vibrates,0);assert.equal(sounds,0);assert.equal(voices,1)})
  await coordinator.play(event,'off',resolver.resolve(action(6),'off')).finished
  ok('off keeps announcement once and no visual/bomb audio',()=>{assert.equal(voices,2);assert.equal(renders,1);assert.equal(sounds,0)})
  const preHit=context(),preHitRenderer=new PlateEffectRenderer({},loader);await preHitRenderer.prepare(preHit);const ph=preHitRenderer.render(preHit);h.tick(7/30*1000);assert.deepEqual(preHit.feedback,[]);ph.cancel();h.tick(2000);ok('cancel before impact suppresses feedback',()=>assert.deepEqual(preHit.feedback,[]));preHitRenderer.dispose();cleanup(preHit)
  registry.clear();cleanup(c)
  ok('texture ownership balanced',()=>textures.forEach(t=>{assert.equal(t.refCount,0);assert(t.isValid)}))
  for(const entry of new EffectAssetCatalog().list().filter(e=>e.id.startsWith('plate-v2.')))ok(`SHA-256 ${entry.id}`,()=>assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(project,entry.source.path))).digest('hex'),entry.sha256))
  console.log(`${checks} plate checks passed`)
})().catch(error=>{console.error(error);process.exitCode=1})
