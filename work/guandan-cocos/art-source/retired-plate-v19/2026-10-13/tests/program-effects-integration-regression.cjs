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
  // Archive files are recoverable; neither a resource path nor a renderer may revive them.
  const archive = JSON.parse(fs.readFileSync(path.join(root,'art-source/retired-program-effects/2026-10-13/archive-manifest.json')))
  for (const row of [...archive.removed,...archive.beforeMergeSnapshots]) {
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,row.archive))).digest('hex'),row.sha256)
  }
  for (const row of archive.removed) assert.equal(fs.existsSync(path.join(root,row.path)),false,row.path)
  assert.equal(fs.existsSync(path.join(effects,'AuthoredPlayEffectRenderer.ts')),false)
  const registry = new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS)
  const renderer = {render:()=>new EffectHandle()}
  for (const key of APPROVED_PLAY_EFFECT_KEYS) registry.register(key,renderer)
  assert.equal(registry.size,9)
  for (const key of PROGRAM_PLAY_EFFECT_KEYS) assert.throws(()=>registry.register(key,{render:()=>new EffectHandle()}),/already registered/)
  for (const key of RETIRED_PLAY_EFFECT_KEYS) {
    assert.equal(registry.resolve(key),null)
    assert.throws(()=>new EffectRendererRegistry([key]).register(key,renderer),/not commercially approved/)
  }
  const controllerSource = fs.readFileSync(path.join(effects,'EffectController.ts'),'utf8')
  for (const name of ['FourBomb','TripleWithPair','Straight','StraightFlush']) assert.equal((controllerSource.match(new RegExp(`new ${name}EffectRenderer\\(`,'g'))??[]).length,1)

  // One arrival callback owns reveal, voice and impact even when flight reports twice.
  const order=[], impacts=[], flights=[]
  const coordinator = new EffectPlaybackCoordinator({
    isAvailable:()=>true, withQuality:(_q,f)=>f(), preparePlayImpact:async()=>true,
    prepareContext:async()=>true, renderContext:()=>new EffectHandle(),
    getFlight:()=>({play:(_cards,_sources,_target,_duration,arrive)=>{
      const handle=new EffectHandle(); flights.push({handle,arrive});order.push('flight');return handle
    }}),
    renderPlayImpact:profile=>{order.push('impact:'+profile.key);const handle=new EffectHandle();impacts.push(handle);return handle},
    playActionVoice:()=>order.push('voice'),playSound:()=>order.push('sound'),vibrate:()=>order.push('vibrate'),
    reportError:(_message,error)=>{throw error},
  })
  let reveals=0
  const a=coordinator.play({...event(PlayType.Straight),onFlightFinish:()=>reveals++},'full',{key:'straight-v2',flightMs:260,haptic:'light',sound:null})
  const b=coordinator.play(event(PlayType.StraightFlush),'full',{key:'straight-flush-v2',flightMs:260,haptic:'medium',sound:null})
  await flush();assert.equal(flights.length,1)
  flights[0].arrive();flights[0].arrive();flights[0].handle.complete();await flush()
  assert.equal(reveals,1);assert.equal(impacts.length,1);assert.equal(flights.length,1,'next action waits for impact completion')
  impacts[0].complete();await flush();assert.equal(await a.finished,'completed');assert.equal(flights.length,2)
  assert.equal(order.filter(s=>s==='voice').length,2);assert.equal(order.filter(s=>s==='vibrate').length,1)
  coordinator.cancelAll('recovery');await flush();assert.equal(await b.finished,'recovery')
  flights[1].arrive();assert.equal(impacts.length,1,'stale arrival after recovery cannot start an effect')

  // Hide during asynchronous prepare cancels the production controller's lane.
  const listeners = new Map()
  h.cc.Game={EVENT_HIDE:'hide',EVENT_SHOW:'show'}
  h.cc.game={on:(key,fn)=>{const list=listeners.get(key)??new Set();list.add(fn);listeners.set(key,list)},off:(key,fn)=>listeners.get(key)?.delete(fn)}
  h.cc.NodePool=class {size(){return 0};clear(){};get(){return null};put(){}}
  const { EffectController }=load('EffectController')
  const controller=new EffectController();controller.node=new h.cc.Node('Controller')
  let releasePrepare, rendered=0
  controller.preparePlayImpact=()=>new Promise(resolve=>{releasePrepare=resolve})
  controller.renderPlayImpact=()=>{rendered++;return new EffectHandle()}
  controller.onEnable()
  const pending=controller.playback.play(event(PlayType.Straight),'full',{key:'straight-v2',flightMs:260,haptic:'none',sound:null})
  await flush();assert.equal(typeof releasePrepare,'function')
  listeners.get('hide').forEach(fn=>fn());releasePrepare(true);await flush()
  assert.equal(await pending.finished,'recovery');assert.equal(rendered,0)
  listeners.get('show').forEach(fn=>fn());controller.onDisable();controller.onDestroy()
  assert.equal(Array.from(listeners.values()).reduce((n,list)=>n+list.size,0),0)
  console.log('One renderer per pattern, archive integrity, serialized arrival, duplicate suppression and background/recovery ownership verified')
})().catch(error=>{console.error(error);process.exitCode=1})
