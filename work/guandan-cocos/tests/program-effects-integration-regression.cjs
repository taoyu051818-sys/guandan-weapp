const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createAuthoredHarness } = require('./support/authored-cocos-harness.cjs')
const root = path.resolve(__dirname, '..'), effects = path.join(root, 'assets/scripts/effects')
const h = createAuthoredHarness(root)
const load = name => h.load(path.join(effects, name+'.ts'))
const { EffectHandle } = load('EffectHandle')
const { EffectPlaybackCoordinator } = load('EffectPlaybackCoordinator')
const { EffectRendererRegistry } = load('EffectRendererRegistry')
const { APPROVED_PLAY_EFFECT_KEYS, PROGRAM_PLAY_EFFECT_KEYS } = load('AuthoredEffectPolicy')
const { RETIRED_PLAY_EFFECT_KEYS } = load('ArchivedPlayVisuals')
const { PlayType } = h.load(path.join(root, 'assets/scripts/core/generated.ts'))
const flush = async () => { for (let i=0;i<20;i++) await Promise.resolve() }
const event = type => ({ action:{type,playerId:'p1',cards:[{id:'a'}]},sourcePositions:[],targetWorldPosition:new h.cc.Vec3() })

;(async () => {
  const revision = JSON.parse(fs.readFileSync(path.join(root,'art-source/effects-wechat-five-v3/2026-10-14/revision.json')))
  const hash = p => crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex')
  const v7 = JSON.parse(fs.readFileSync(path.join(root,'art-source/retired-five-v3/2026-10-14/revision.json')))
  const performance = JSON.parse(fs.readFileSync(path.join(root,'art-source/effect-performance/2026-10-14/revision.json')))
  const seven = JSON.parse(fs.readFileSync(path.join(root,'art-source/retired-seven-bomb/2026-10-14/revision.json')))
  const complete = JSON.parse(fs.readFileSync(path.join(root,'art-source/effect-complete-playback/2026-10-14/revision.json')))
  const completeHash = (file, prior) => {
    const next=complete.files.find(row=>row.path===file)
    if(next){assert.equal(next.sha256,prior,'complete playback starts at the protected revision');return next.currentSha256}
    return prior
  }
  for(const row of complete.files){assert.equal(hash(row.archive),row.sha256);assert.equal(hash(row.path),row.currentSha256)}
  const sevenHash = (file, prior) => {
    const next = seven.files.find(row=>row.path===file)
    if (next) { assert.equal(next.sha256,prior,'B75 starts at the protected revision'); return completeHash(file,next.currentSha256) }
    return completeHash(file,prior)
  }
  for (const row of seven.files) { assert.equal(hash(row.archive),row.sha256); assert.equal(hash(row.path),completeHash(row.path,row.currentSha256)) }
  for (const row of seven.protectedCurrentFiles) assert.equal(hash(row.path),completeHash(row.path,row.sha256),`unrelated effect changed: ${row.path}`)
  const performanceHash = (file, prior) => {
    const next = performance.files.find(row=>row.path===file)
    if (next) { assert.equal(next.sha256,prior,'performance change starts at the protected revision'); return sevenHash(file,next.currentSha256) }
    return sevenHash(file,prior)
  }
  for (const row of performance.files) { assert.equal(hash(row.archive),row.sha256); assert.equal(hash(row.path),sevenHash(row.path,row.currentSha256)) }
  const finalHash = (file, prior) => {
    const next = v7.files.find(row=>row.path===file)
    if(next) { assert.equal(next.sha256,prior,'V07 starts from the protected V03 revision'); return performanceHash(file,next.currentSha256) }
    return performanceHash(file,prior)
  }
  for (const row of v7.files) { assert.equal(hash(row.archive),row.sha256); assert.equal(hash(row.path),performanceHash(row.path,row.currentSha256)) }
  for (const row of v7.removed) { assert.equal(hash(row.archive),row.sha256); assert.equal(fs.existsSync(path.join(root,row.path)),false) }
  for (const row of v7.protectedCurrentFiles) assert.equal(hash(row.path),performanceHash(row.path,row.sha256),'unrelated effect or shared runtime changed')
  for (const row of revision.files) { assert.equal(hash(row.archive),row.sha256); assert.equal(hash(row.path),finalHash(row.path,row.currentSha256)) }
  // Archive files are recoverable; neither a resource path nor a renderer may revive them.
  for (const archivePath of ['art-source/retired-six-bomb/2026-10-13/archive-manifest.json', 'art-source/retired-program-effects/2026-10-13/archive-manifest.json', 'art-source/retired-plate-v19/2026-10-13/archive-manifest.json', 'art-source/tube-v2-integration-baseline/2026-10-13/archive-manifest.json']) {
  const archive = JSON.parse(fs.readFileSync(path.join(root,archivePath)))
  for (const row of [...archive.removed,...archive.beforeMergeSnapshots]) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,row.archive))).digest('hex'),row.sha256)
  }
  for (const row of archive.protectedCurrentFiles ?? []) {
    const updated = revision.files.find(r => r.path === row.path)
    if (updated) assert.equal(updated.sha256,row.sha256,'supersession starts from protected version')
    assert.equal(hash(row.path),finalHash(row.path,updated?.currentSha256 ?? row.sha256),`protected effect changed: ${row.path}`)
  }
  for (const row of archive.removed) assert.equal(fs.existsSync(path.join(root,row.path)),false,row.path)
  }
  assert.equal(fs.existsSync(path.join(effects,'AuthoredPlayEffectRenderer.ts')),false)
  assert.equal(fs.existsSync(path.join(effects,'PlateSequenceRenderer.ts')),false)
  assert.equal(fs.existsSync(path.join(effects,'CardPatternEffectRenderer.ts')),false)
  const registry = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS)
  const renderer = {render:()=>new EffectHandle()}
  for (const key of APPROVED_PLAY_EFFECT_KEYS) registry.register(key,renderer)
  assert.equal(registry.size,10)
  for (const key of PROGRAM_PLAY_EFFECT_KEYS) assert.throws(()=>registry.register(key,{render:()=>new EffectHandle()}),/already registered/)
  for (const key of RETIRED_PLAY_EFFECT_KEYS) {
    assert.equal(registry.resolve(key),null)
    assert.throws(()=>new EffectRendererRegistry([key]).register(key,renderer),/not commercially approved/)
  }
  const controllerSource = fs.readFileSync(path.join(effects,'EffectController.ts'),'utf8')
  for (const name of ['SevenBomb','Bomb05','SixBombFireball','FourBomb','TripleWithPair','Straight','StraightFlush','Plate','Tube']) assert.equal((controllerSource.match(new RegExp(`new ${name}EffectRenderer\\(`,'g'))??[]).length,1)

  // One arrival callback owns reveal, voice and impact even when flight reports twice.
  const order=[], impacts=[], flights=[]
  const coordinator = new EffectPlaybackCoordinator({
    isAvailable:()=>true, withQuality:(_q,f)=>f(), prepareFlight: async () => true, preparePlayImpact:async()=>true,
    prepareContext:async()=>true, renderContext:()=>new EffectHandle(),
    getFlight:()=>({play:(_cards,_sources,_target,_duration,arrive)=>{
      const handle=new EffectHandle(); flights.push({handle,arrive});order.push('flight');return handle
    }}),
    renderPlayImpact:profile=>{order.push('impact:'+profile.key);const handle=new EffectHandle();impacts.push(handle);return handle},
    playActionVoice:()=>order.push('voice'),playSound:()=>order.push('sound'),vibrate:()=>order.push('vibrate'),
    reportError:(_message,error)=>{throw error},
  })
  let reveals=0
  const a=coordinator.play({...event(PlayType.Tube),onFlightFinish:()=>reveals++},'full',{key:'tube-v2',flightMs:260,haptic:'light',sound:null})
  const b=coordinator.play(event(PlayType.Plate),'full',{key:'plate-v2',flightMs:260,haptic:'medium',sound:null})
  await flush();assert.equal(flights.length,2,'both normal triggers start without a lane queue')
  flights[0].arrive();flights[0].arrive();flights[0].handle.complete();await flush()
  assert.equal(reveals,1);assert.equal(impacts.length,1)
  flights[1].arrive();flights[1].handle.complete();await flush()
  assert.equal(impacts.length,2);assert(impacts.every(handle=>handle.isActive))
  impacts[1].complete();await flush();assert.equal(await b.finished,'completed');assert(a.isActive)
  impacts[0].complete();await flush();assert.equal(await a.finished,'completed')
  assert.equal(order.filter(s=>s==='voice').length,2);assert.equal(order.filter(s=>s==='vibrate').length,1)
  const c=coordinator.play(event(PlayType.Tube),'full',{key:'tube-v2',flightMs:260,haptic:'light',sound:null})
  await flush();coordinator.cancelAll('destroyed');await flush();assert.equal(await c.finished,'destroyed')
  flights[2].arrive();assert.equal(impacts.length,2,'late arrival after teardown cannot revive an effect')

  // Backgrounding pauses the engine; only teardown cancels the production lane.
  const listeners = new Map()
  h.cc.Game={EVENT_HIDE:'hide',EVENT_SHOW:'show'}
  h.cc.game={on:(key,fn)=>{const list=listeners.get(key)??new Set();list.add(fn);listeners.set(key,list)},off:(key,fn)=>listeners.get(key)?.delete(fn)}
  h.cc.NodePool=class {size(){return 0};clear(){};get(){return null};put(){}}
  const { EffectController }=load('EffectController')
  const controller=new EffectController();controller.node=new h.cc.Node('Controller')
  let releasePrepare, rendered=0, capturedQuality
  const liveFlight=new EffectHandle(),liveImpact=new EffectHandle()
  controller.playback.dependencies.prepareFlight=async()=>true
  controller.preloadResources=async()=>{}
  controller.preparePlayImpact=()=>new Promise(resolve=>{releasePrepare=resolve})
  controller.flight={play:()=>liveFlight,cancelAll:()=>{}}
  controller.renderPlayImpact=()=>{rendered++;capturedQuality=controller.quality;return liveImpact}
  controller.onEnable()
  const pending=controller.playback.play(event(PlayType.Tube),'full',{key:'tube-v2',flightMs:260,haptic:'none',sound:null})
  await flush();assert.equal(typeof releasePrepare,'function')
  listeners.get('hide').forEach(fn=>fn());releasePrepare(true);await flush()
  assert(pending.isActive);assert.equal(rendered,0)
  listeners.get('show').forEach(fn=>fn());await flush()
  controller.resetForRecovery(9);controller.configure('off',false)
  assert(pending.isActive&&liveFlight.isActive,'recovery and quality settings cannot truncate an active flight')
  liveFlight.complete();await flush();assert.equal(capturedQuality,'full','trigger quality is immutable across settings changes')
  assert(pending.isActive&&liveImpact.isActive);controller.resetForRecovery(0)
  assert(liveImpact.isActive,'snapshot rebasing cannot cancel the authored tail')
  liveImpact.complete();await flush();assert.equal(await pending.finished,'completed')
  const teardown=controller.playback.play(event(PlayType.Tube),'full',{key:'tube-v2',flightMs:260,haptic:'none',sound:null})
  await flush();controller.onDisable();controller.onDestroy()
  assert.equal(await teardown.finished,'destroyed')
  assert.equal(Array.from(listeners.values()).reduce((n,list)=>n+list.size,0),0)
  console.log('One renderer per pattern, archive integrity, independent overlapping playback, duplicate suppression and background/recovery ownership verified')
})().catch(error=>{console.error(error);process.exitCode=1})
