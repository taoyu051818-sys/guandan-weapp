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
const { SixBombFireballEffectRenderer } = h.load(path.join(effects, 'SixBombFireballEffectRenderer.ts'))
const { SIX_BOMB_FIREBALL_VFX, unusedConfiguration } = h.load(path.join(effects, 'SixBombFireballVfxConfig.ts'))
const { EffectAssetCatalog } = h.load(path.join(effects, 'EffectAssetCatalog.ts'))
const { EffectProfileResolver } = h.load(path.join(effects, 'EffectProfileResolver.ts'))
const { EffectRendererRegistry } = h.load(path.join(effects, 'EffectRendererRegistry.ts'))
const { EffectPlaybackCoordinator } = h.load(path.join(effects, 'EffectPlaybackCoordinator.ts'))
const { EffectHandle } = h.load(path.join(effects, 'EffectHandle.ts'))
const { REJECTED_NON_COMMERCIAL_VFX } = h.load(path.join(effects, 'ArchivedPlayVisuals.ts'))
const { APPROVED_PLAY_EFFECT_KEYS } = h.load(path.join(effects, 'AuthoredEffectPolicy.ts'))
const { PlayType } = h.load(path.join(project, 'assets/scripts/core/generated.ts'))
const resolver = new EffectProfileResolver()
const action = n => ({ type: PlayType.Bomb, cards: Array.from({ length: n }, (_, i) => ({ id: String(i), rank: '3', suit: 'Spades' })), resolution: { length: n } })
const assetRoot = path.join(project, 'assets/game-assets')
const manifest = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/six-bomb-fireball-v1/six-bomb-fireball-runtime-manifest.json')))
const map = JSON.parse(fs.readFileSync(path.join(assetRoot, 'effects/six-bomb-fireball-v1/six-bomb-fireball-frame-map.json')))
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
  c.event = { action: action(6) }; c.feedback = []; c.children=[]
  c.services = { ...c.services, playSound: x => c.feedback.push(['sound', x]), vibrate: x => c.feedback.push(['haptic', x]),
    shake: x => { c.feedback.push(['shake', x]); const child=new EffectHandle();c.children.push(child);return child },
    reactTableCards: x => { c.feedback.push(['reaction', x.strength]); const child=new EffectHandle();c.children.push(child);return child }, notifyImpact: () => c.feedback.push(['impact']) }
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
  ok('Six-card bomb maps to approved versioned key', () => assert.equal(resolver.resolve(action(6), 'full').key, 'six-bomb-fireball-v1'))
  for (const type of ['Single','Pair','Triple','Rocket']) ok(`${type} unchanged`, () => assert.equal(resolver.resolve({...action(6),type:PlayType[type]},'full').key,'play-normal'))
  for(const [type,key] of [['Straight','straight-v2'],['Plate','plate-v2'],['StraightFlush','straight-flush-v2']]) ok(`${type} mapping preserved`,()=>assert.equal(resolver.resolve({...action(6),type:PlayType[type]},'full').key,key))
  ok('TripleWithPair remains approved',()=>assert.equal(resolver.resolve({...action(5),type:PlayType.TripleWithPair},'full').key,'triple-with-pair-v2'))
  ok('Bomb 4 remains four-bomb-v2', () => assert.equal(resolver.resolve({...action(4),type:PlayType.Bomb},'full').key,'four-bomb-v2'))
  for (const quality of ['full','reduced']) ok(`${quality} ordinary semantics and actual duration`, () => {
    const q=resolver.resolve(action(6),quality); assert.equal(q.durationMs,(56/60*1000)); assert.equal(q.sound,'bomb'); assert.equal(q.shake,quality==='full'?'medium':'none'); assert.equal(q.haptic,quality==='full'?'heavy':'none')
  })
  const registry = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS), renderer = new SixBombFireballEffectRenderer({},loader)
  registry.register('six-bomb-fireball-v1',renderer)
  ok('new key registers',()=>assert.equal(registry.resolve('six-bomb-fireball-v1'),renderer))
  for (const row of REJECTED_NON_COMMERCIAL_VFX) for(const key of row.effectKeys) ok(`old ${key} remains rejected`,()=>assert.throws(()=>registry.register(key.replace('*','victory'),renderer)))
  ok('manifest validates',()=>assert.equal(h.pure('AuthoredEffectManifestValidator').parseAuthoredEffectManifest(manifest).durationMs,(56/60*1000)))
  ok('one target-local layer, exact timing and no extra title/dimmer',()=>{
    assert.equal(manifest.coordinateSpace,'impact-local');assert.equal(manifest.fps,60);assert.equal(manifest.totalFrames,56)
    assert.equal(manifest.layers.length,1);assert.equal(manifest.layers[0].endFrame,56)
    assert.equal(map.sequences['six-bomb-fireball-v1.fireball'].length,56)
    assert.deepEqual(manifest.events,[{name:'impact',frame:0}])
    for(const sample of manifest.layers[0].samples){assert.deepEqual(sample.position,[0,0]);assert.deepEqual(sample.scale,[.75,.75])}
  })
  ok('four audited transparent PNG pages; linear filtering without mipmaps',()=>{
    assert.equal(map.pages.length,4)
    for(const page of map.pages){assert(page.size.every(n=>n<=2048));const m=JSON.parse(fs.readFileSync(path.join(assetRoot,'effects/six-bomb-fireball-v1',page.file+'.meta')));assert.equal(m.subMetas['6c48a'].userData.mipfilter,'none');assert.equal(m.subMetas['6c48a'].userData.minfilter,'linear');assert.equal(m.userData.fixAlphaTransparencyArtifacts,false)}
  })
  for(const [n,key] of [[4,'four-bomb-v2'],[5,'five-bomb-v7'],[6,'six-bomb-fireball-v1'],[7,'seven-bomb-v3-b75'],[8,'bomb-large']])ok(`bomb ${n} maps once`,()=>assert.equal(resolver.resolve(action(n),'full').key,key))
  const wrong=context();wrong.event.action=action(5);ok('reject five-card context with forged six-card profile',()=>assert(!renderer.supports(wrong)));cleanup(wrong)
  assert.throws(()=>registry.register('six-bomb',renderer),/not commercially approved/)
  const c=context(),before=h.nodes.size
  assert(await registry.prepare(c))
  ok('prepare allocates no nodes',()=>assert.equal(h.nodes.size,before))
  const cutCount=cuts,loadCount=calls.length; await registry.prepare(c)
  ok('warm cache creates no new frames or loads',()=>{assert.equal(cuts,cutCount);assert.equal(calls.length,loadCount)})
  const handle=registry.render(c),captured=[snapshot(c,0)]
  for(let f=1;f<56;f++){h.tick(1000/60);captured.push(snapshot(c,f))}
  ok('all 56 frame bindings preserve map order',()=>{
    captured.forEach((row,f)=>assert.deepEqual({...row.layers[0].frameInfo.rect}, Object.fromEntries(['x','y','width','height'].map((k,i)=>[k,map.frames[map.sequences['six-bomb-fireball-v1.fireball'][f]].rect[i]]))))
  })
  ok('one impact shake/reaction and no renderer-owned audio/haptic',()=>assert.deepEqual(c.feedback,[['shake','medium'],['reaction','medium']]))
  h.tick(1000/60)
  ok('complete releases nodes',()=>{assert.equal(handle.finishReason,'completed');assert.equal(c.nodePool.activeCount,0);assert.equal(c.roots.topRoot.children.length,0);assert(c.children.every(child=>!child.isActive))})
  if(process.env.SIX_FIREBALL_DRAW_CAPTURE)fs.writeFileSync(process.env.SIX_FIREBALL_DRAW_CAPTURE,JSON.stringify(captured,null,2))
  for(const quality of ['full','reduced','off']) {
    const q=context(quality),rr=new SixBombFireballEffectRenderer({},loader),count=h.nodes.size
    await rr.prepare(q);const hh=rr.render(q);h.tick(10/60*1000)
    ok(`${quality} required core and node budget`,()=>{assert.equal(q.nodePool.activeCount,quality==='off'?0:1);if(quality!=='off')assert(snapshot(q,10).layers.some(l=>l.id==='FIREBALL'&&l.visible));else assert.equal(h.nodes.size,count)})
    hh.cancel('skipped');h.tick(2000)
    ok(`${quality} cancel releases every visual and timer`,()=>{assert.equal(q.nodePool.activeCount,0);assert.equal(q.roots.topRoot.children.length,0);assert.equal(h.tweens.size,0)})
    rr.dispose();cleanup(q)
  }
  for(const rate of [.9,1,1.1]) {
    const q=context(),rr=new SixBombFireballEffectRenderer({playbackRate:rate},loader);await rr.prepare(q);const hh=rr.render(q)
    h.tick((56/60*1000)/rate-1);ok(`rate ${rate} duration not truncated`,()=>assert(hh.isActive));h.tick(1.001);ok(`rate ${rate} finish at manifest/rate`,()=>assert.equal(hh.finishReason,'completed'));rr.dispose();cleanup(q)
  }
  for(const position of [[-10,63],[400,-125]]) {
    c.targetWorldPosition=new cc.Vec3(...position);const hh=renderer.render(c)
    ok(`actual target ${position} anchors whole effect`,()=>{const content=c.roots.topRoot.children[0].children[0];assert.equal(content.position.x,position[0]);assert.equal(content.position.y,position[1]);assert.equal(content.scale.x,1)})
    hh.cancel();h.flush()
  }
  const replayCuts=cuts
  for(let i=0;i<30;i++){const hh=renderer.render(c);h.tick(280);hh.cancel('replaced');h.flush()}
  ok('30 replays have no dirty state or per-render slicing',()=>{assert.equal(c.nodePool.activeCount,0);assert.equal(cuts,replayCuts);assert(c.feedback.every(([kind])=>kind==='shake'||kind==='reaction'))})
  const stress=[]; const stableNodes=h.nodes.size, stableLoads=calls.length, stableCuts=cuts
  for(let i=0;i<40;i++){
    const hh=renderer.render(c);h.tick(i<20?(56/60*1000):280);if(i>=20)hh.cancel('replaced');h.flush()
    const row={cycle:i+1,mode:i<20?'complete':'interrupt',reason:hh.finishReason,activeNodes:c.nodePool.activeCount,topChildren:c.roots.topRoot.children.length,liveNodes:h.nodes.size,tweens:h.tweens.size,loads:calls.length,cuts}
    assert.equal(row.activeNodes,0);assert.equal(row.topChildren,0);assert.equal(row.liveNodes,stableNodes);assert.equal(row.tweens,0);assert.equal(row.loads,stableLoads);assert.equal(row.cuts,stableCuts);assert.equal(row.reason,i<20?'completed':'replaced');stress.push(row)
  }
  ok('20 complete + 20 interrupted cycles retain no roots/tweens/nodes or repeated loads/cuts',()=>assert.equal(stress.length,40))
  if(process.env.SIX_FIREBALL_STRESS_REPORT)fs.writeFileSync(process.env.SIX_FIREBALL_STRESS_REPORT,JSON.stringify({status:'PASS',cycles:stress},null,2))
  const large=context(),scaled=new SixBombFireballEffectRenderer({effectScale:1.5},loader);await scaled.prepare(large);const sh=scaled.render(large)
  ok('effectScale only at content root',()=>assert.equal(large.roots.topRoot.children[0].children[0].scale.x,1.5));sh.cancel();scaled.dispose();cleanup(large)
  const waiting=context(),delayed=new SixBombFireballEffectRenderer({}, {...loader,json:(_p,signal)=>new Promise((_r,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel')), {once:true}))})
  const pending=delayed.prepare(waiting);delayed.dispose();assert.equal(await pending,false)
  ok('dispose during load never renders',()=>assert.equal(waiting.nodePool.activeCount,0));cleanup(waiting)
  // Exercise the real production scheduler, including duplicate arrival and off voice.
  let flightCallback,flightHandle,renders=0,voices=0,sounds=0,vibrates=0
  const coordinator=new EffectPlaybackCoordinator({isAvailable:()=>true,getFlight:()=>({play:(...args)=>{flightCallback=args[4];flightHandle=new EffectHandle();return flightHandle}}),withQuality:(_q,fn)=>fn(),prepareFlight: async () => true, preparePlayImpact:async()=>true,renderPlayImpact:()=>{renders++;return EffectHandle.completed()},prepareContext:async()=>true,renderContext:()=>EffectHandle.completed(),playSound:()=>sounds++,playActionVoice:()=>voices++,vibrate:()=>vibrates++,reportError:(_m,e)=>{throw e}})
  const event={action:action(6),sourcePositions:[],targetWorldPosition:new cc.Vec3()},ch=coordinator.play(event,'full',resolver.resolve(action(6),'full'));await new Promise(setImmediate)
  ok('ordinary flight precedes effect and voice plays once',()=>{assert.equal(renders,0);assert.equal(voices,1)})
  flightCallback();flightCallback();flightHandle.complete();await ch.finished
  ok('duplicate arrival does not replay effect or ordinary haptic',()=>{assert.equal(renders,1);assert.equal(vibrates,1);assert.equal(sounds,1);assert.equal(voices,1)})
  await coordinator.play(event,'off',resolver.resolve(action(6),'off')).finished
  ok('off keeps announcement once and no visual and one semantic bomb sound',()=>{assert.equal(voices,2);assert.equal(renders,1);assert.equal(sounds,2)})
  registry.clear();cleanup(c)
  ok('texture ownership balanced',()=>textures.forEach(t=>{assert.equal(t.refCount,0);assert(t.isValid)}))
  for(const entry of new EffectAssetCatalog().list().filter(e=>e.id.startsWith('six-bomb-fireball-v1.')))ok(`SHA-256 ${entry.id}`,()=>assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(project,entry.source.path))).digest('hex'),entry.sha256))
  console.log(`${checks} six-card fireball checks passed`)
})().catch(error=>{console.error(error);process.exitCode=1})
