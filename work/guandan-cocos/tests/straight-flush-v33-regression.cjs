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
cc.Material = class extends Asset {}; cc.Texture2D = Texture2D; cc.JsonAsset = class extends Asset {}
cc.Rect = class { constructor (x, y, width, height) { Object.assign(this, { x, y, width, height }) } }
cc.Size = class { constructor (width, height) { Object.assign(this, { width, height }) } }
cc.Vec2 = class { constructor (x, y) { Object.assign(this, { x, y }) } }
cc.SpriteFrame.prototype.reset = function (info) { this.info = info; cuts++ }
cc.SpriteFrame.prototype.destroy = function () { this.isValid = false }
const { StraightFlushEffectRenderer } = h.load(path.join(effects, 'StraightFlushEffectRenderer.ts'))
const { STRAIGHT_FLUSH_VFX, configureStraightFlushManifest } = h.load(path.join(effects, 'StraightFlushVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { COMMERCIAL_PLAY_EFFECT_KEYS, REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.StraightFlush, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/straight-flush-v2/straight-flush-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/straight-flush-v2/straight-flush-frame-map.json')))
const textures = new Map(), materials = new Map(), calls = []
const loader = {
  material: async resource => {if(!materials.has(resource))materials.set(resource,new cc.Material());return materials.get(resource)},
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
  ok('StraightFlush maps to straight-flush-v2',()=>assert.equal(resolver.resolve(action(5),'full').key,'straight-flush-v2'))
  for(const [type,key] of [['Straight','straight-v2'],['TripleWithPair','triple-with-pair-v2'],['Single','play-normal'],['Pair','play-normal'],['Triple','play-normal'],['Tube','tube-v2'],['Plate','plate-v2'],['Rocket','play-normal']])ok(`${type} mapping preserved`,()=>assert.equal(resolver.resolve({...action(5),type:PlayType[type]},'full').key,key))
  for(const [n,key] of [[4,'four-bomb-v2'],[5,'five-bomb-v7'],[6,'six-bomb-fireball-v1'],[7,'seven-bomb-v3-b75'],[8,'bomb-large']])ok(`Bomb ${n} unchanged`,()=>assert.equal(resolver.resolve({...action(n),type:PlayType.Bomb},'full').key,key))
  for(const quality of ['full','reduced'])ok(`${quality} 2000ms and feedback semantics`,()=>{const p=resolver.resolve(action(5),quality);assert.equal(p.durationMs,2000);assert.equal(p.sound,null);assert.equal(p.shake,'none');assert.equal(p.haptic,quality==='full'?'medium':'none')})
  const registry=new EffectRendererRegistry(h.load(path.join(effects, 'AuthoredEffectPolicy.ts')).APPROVED_PLAY_EFFECT_KEYS),renderer=new StraightFlushEffectRenderer({},loader)
  registry.register('straight-flush-v2',renderer)
  ok('approved key registers',()=>assert.equal(registry.resolve('straight-flush-v2'),renderer))
  for(const row of REJECTED_NON_COMMERCIAL_VFX)for(const key of row.effectKeys)ok(`old ${key} rejected`,()=>assert.throws(()=>registry.register(key.replace('*','victory'),renderer)))
  const validator=h.pure('AuthoredEffectManifestValidator')
  ok('schema v2 validated',()=>assert.equal(validator.parseAuthoredEffectManifest(manifest).schemaVersion,2))
  ok('unknown blend rejected',()=>{const m=structuredClone(manifest);m.layers[0].blendMode='multiply';assert.throws(()=>validator.parseAuthoredEffectManifest(m),/blendMode/)})
  ok('v1 cannot silently opt into Screen',()=>assert.throws(()=>validator.parseAuthoredEffectManifest({...manifest,schemaVersion:1}),/blendMode/))
  ok('no Preview/card resources',()=>{assert.equal(manifest.coordinateSpace,'impact-local');assert.equal(manifest.totalFrames,60);assert(!/table|cards|hand|hud|preview|avatar/i.test(JSON.stringify(manifest)));assert(!fs.readdirSync(path.join(assetRoot,'effects/straight-flush-v2')).some(n=>/table|background|cards|spade|heart|club|diamond|hud|mp4|mov|gif/i.test(n)))})
  for(const id of ['TITLE_STRAIGHT_FLUSH','LOTUS_BODY','LOTUS_GOLD_RIM','MAIN_BLAST_FRONT','MAIN_BLAST_BACK','SECONDARY_BLAST','PINK_TRAIL'])ok(`independent ${id} exists`,()=>assert(manifest.layers.some(l=>l.id===id)))
  ok('title is a standalone PNG static sprite',()=>{const l=manifest.layers.find(l=>l.id==='TITLE_STRAIGHT_FLUSH');assert.equal(l.kind,'sprite');const frame=map.frames[map.sprites[l.assetId]];assert.equal(map.pages.find(p=>p.id===frame.page).file,'straight-flush-title.png')})
  ok('lotus has 53 actually visible distinct states',()=>assert.equal(new Set(map.sequences['straight-flush-v2.lotus_body'].filter(k=>k!=='empty')).size,53))
  ok('96 photon recipes share only two sprites',()=>{const ls=manifest.layers.filter(l=>l.id.startsWith('PHOTON_'));assert.equal(ls.length,96);assert.equal(new Set(ls.map(l=>map.sprites[l.assetId])).size,2)})
  ok('V33 Secondary F10 X/Y include 150% size exactly',()=>{const s=manifest.layers.find(l=>l.id==='SECONDARY_BLAST').samples[10];assert(Math.abs(s.scale[0]-3.10462433787667*.553571434020996)<1e-8);assert(Math.abs(s.scale[1]-.758432208787207*.553571434020996)<1e-8);assert(Math.abs(s.position[1]-5.53571434020996)<1e-8)})
  ok('secondary invisible after F39',()=>assert(map.sequences['straight-flush-v2.secondary_blast'].slice(39).every(k=>k==='empty')))
  ok('painter order matches AEP fronts and backs',()=>{const order=id=>manifest.layers.find(l=>l.id===id).order;assert(order('MAIN_BLAST_BACK')<order('SECONDARY_BLAST'));assert(order('SECONDARY_BLAST')<order('PINK_TRAIL'));for(let i=1;i<=9;i++){assert(order('PINK_TRAIL')<order('STAR_'+i));assert(order('STAR_'+i)<order('LOTUS_HALO'));}assert(order('SECONDARY_BLAST')<order('LOTUS_BODY'));assert(order('LOTUS_BODY')<order('LOTUS_GOLD_RIM'));assert(order('LOTUS_GOLD_RIM')<order('TITLE_STRAIGHT_FLUSH'));assert(order('TITLE_STRAIGHT_FLUSH')<order('MAIN_BLAST_FRONT'))})
  ok('actual Normal Add Screen retained',()=>{assert.equal(manifest.layers.find(l=>l.id==='MAIN_BLAST_FRONT').blendMode,'screen');assert.equal(manifest.layers.find(l=>l.id==='PHOTON_1').blendMode,'add');assert.equal(manifest.layers.find(l=>l.id==='SECONDARY_BLAST').blendMode,'normal');assert.equal(manifest.layers.find(l=>l.id==='MOTE_3').blendMode,'normal');assert.equal(manifest.layers.find(l=>l.id==='STAR_1').blendMode,'normal')})
  ok('advanced defaults reproduce approved manifest',()=>assert.equal(configureStraightFlushManifest(manifest,{advanced:{secondaryBlastScaleMultiplier:1}}),manifest))
  ok('advanced scale is additional, immutable, never double 150%',()=>{const text=JSON.stringify(manifest),m=configureStraightFlushManifest(manifest,{advanced:{secondaryBlastScaleMultiplier:1.2}});assert.equal(m.layers.find(l=>l.id==='SECONDARY_BLAST').samples[10].scale[0],manifest.layers.find(l=>l.id==='SECONDARY_BLAST').samples[10].scale[0]*1.2);assert.equal(JSON.stringify(manifest),text);assert.throws(()=>new StraightFlushEffectRenderer({advanced:{lotusScaleMultiplier:0}},loader))})
  ok('atlas/filter limits',()=>{for(const page of map.pages){assert(page.size.every(n=>n<=2048));const m=JSON.parse(fs.readFileSync(path.join(assetRoot,'effects/straight-flush-v2',page.file+'.meta'))).subMetas['6c48a'].userData;assert.equal(m.minfilter,'linear');assert.equal(m.mipfilter,'none');assert.equal(m.wrapModeS,'clamp-to-edge')}})
  const c=context(),before=h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare allocates no nodes',()=>assert.equal(h.nodes.size,before))
  const cutCount=cuts,loadCount=calls.length; await registry.prepare(c)
  ok('warm cache creates no new frames or loads',()=>{assert.equal(cuts,cutCount);assert.equal(calls.length,loadCount)})
  const handle=registry.render(c),captured=[snapshot(c,0)]
  for(let f=1;f<60;f++){h.tick(1000/30);captured.push(snapshot(c,f))}
  ok('all layers bound in actual sampled painter order',()=>assert.deepEqual(captured[13].layers.map(l=>l.id),[...manifest.layers].sort((a,b)=>a.order-b.order).map(l=>l.id)))
  ok('F59 clear and renderer emits no duplicate feedback',()=>{assert(captured[59].layers.every(l=>!l.visible||l.opacity===0||l.frameInfo.rect.width===1));assert.deepEqual(c.feedback,[])})
  h.tick(1000/30)
  ok('complete releases nodes',()=>{assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0)})
  if(process.env.STRAIGHT_FLUSH_DRAW_CAPTURE)fs.writeFileSync(process.env.STRAIGHT_FLUSH_DRAW_CAPTURE,JSON.stringify(captured,null,2))
  for(const quality of ['full','reduced','off']) {
    const q=context(quality),rr=new StraightFlushEffectRenderer({},loader),count=h.nodes.size
    await rr.prepare(q);const hh=rr.render(q);h.tick(10/30*1000)
    ok(`${quality} required core and node budget`,()=>{assert.equal(q.nodePool.activeCount,quality==='off'?0:quality==='full'?129:6);if(quality!=='off')assert(snapshot(q,10).layers.some(l=>l.id==='LOTUS_BODY'&&l.visible));else assert.equal(h.nodes.size,count)})
    hh.cancel('skipped');h.tick(2000)
    ok(`${quality} cancel releases every visual and timer`,()=>{assert.equal(q.nodePool.activeCount,0);assert.equal(q.roots.topRoot.children.length,0);assert.equal(h.tweens.size,0)})
    rr.dispose();cleanup(q)
  }
  for(const rate of [.9,1,1.1]) {
    const q=context(),rr=new StraightFlushEffectRenderer({playbackRate:rate},loader);await rr.prepare(q);const hh=rr.render(q)
    h.tick(2000/rate-1);ok(`rate ${rate} duration not truncated`,()=>assert(hh.isActive));h.tick(1.001);ok(`rate ${rate} finish at manifest/rate`,()=>assert.equal(hh.finishReason,'completed'));rr.dispose();cleanup(q)
  }
  for(const position of [[-10,63],[400,-125]]) {
    c.targetWorldPosition=new cc.Vec3(...position);const hh=renderer.render(c)
    ok(`actual target ${position} anchors whole effect`,()=>{const content=c.roots.topRoot.children[0].children[0];assert.equal(content.position.x,position[0]);assert.equal(content.position.y,position[1]);assert.equal(content.scale.x,1)})
    hh.cancel();h.flush()
  }
  const v2Handle=renderer.render(c)
  ok('Screen and Add bind prepared materials',()=>{const content=c.roots.topRoot.children[0].children[0];assert(content.children.find(n=>n.name==='MAIN_BLAST_FRONT').getComponent(cc.Sprite).customMaterial);assert(content.children.find(n=>n.name==='PHOTON_1').getComponent(cc.Sprite).customMaterial)})
  v2Handle.cancel();h.flush()
  const title=structuredClone(manifest.layers.find(l=>l.id==='TITLE_STRAIGHT_FLUSH'));delete title.blendMode
  const prepared=renderer.prepared.get('full')
  const {playAuthoredEffect}=h.load(path.join(effects,'authored/AuthoredEffectRuntime.ts'))
  const legacy=playAuthoredEffect({context:c,manifest:{...manifest,schemaVersion:1,layers:[title]},assets:prepared.assets})
  ok('v2 pooled node returns to v1 Normal without dirty material',()=>assert.equal(c.roots.topRoot.children[0].children[0].children[0].getComponent(cc.Sprite).customMaterial,null))
  legacy.cancel();h.flush()
  const broken=context(),missing=new StraightFlushEffectRenderer({}, {...loader,material:async()=>{throw Error('missing material')}})
  assert.equal(await missing.prepare(broken),false)
  ok('missing blend material fails before creating visual nodes',()=>assert.equal(broken.nodePool.activeCount,0));missing.dispose();cleanup(broken)
  const replayCuts=cuts
  for(let i=0;i<30;i++){const hh=renderer.render(c);h.tick(280);hh.cancel('replaced');h.flush()}
  ok('30 replays have no dirty state or per-render slicing',()=>{assert.equal(c.nodePool.activeCount,0);assert.equal(cuts,replayCuts);assert.deepEqual(c.feedback,[])})
  const large=context(),scaled=new StraightFlushEffectRenderer({effectScale:1.5},loader);await scaled.prepare(large);const sh=scaled.render(large)
  ok('effectScale only at content root',()=>assert.equal(large.roots.topRoot.children[0].children[0].scale.x,1.5));sh.cancel();scaled.dispose();cleanup(large)
  const waiting=context(),delayed=new StraightFlushEffectRenderer({}, {...loader,json:(_p,signal)=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')), {once:true}))})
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
  ok('material leases balanced',()=>materials.forEach(m=>assert.equal(m.refCount,0)))
  ok('texture ownership balanced',()=>textures.forEach(t=>{assert.equal(t.refCount,0);assert(t.isValid)}))
  for(const entry of new EffectAssetCatalog().list().filter(e=>e.id.startsWith('straight-flush-v2.')))ok(`SHA-256 ${entry.id}`,()=>assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(project,entry.source.path))).digest('hex'),entry.sha256))
  console.log(`${checks} straight-flush checks passed`)
})().catch(error=>{console.error(error);process.exitCode=1})
