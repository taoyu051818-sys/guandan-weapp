const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs')
const {createAuthoredHarness}=require('./support/authored-cocos-harness.cjs')
const root=path.resolve(__dirname,'..'),h=createAuthoredHarness(root)
const {EffectResourcePreloader}=h.load(path.join(root,'assets/scripts/effects/EffectResourcePreloader.ts'))
const {APPROVED_PLAY_EFFECT_KEYS}=h.load(path.join(root,'assets/scripts/effects/AuthoredEffectPolicy.ts'))
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve()}
const watchdog=setTimeout(()=>{throw Error('preload lifecycle did not settle')},10000)
;(async()=>{
  const calls=[],pending=[];let active=0,peak=0
  const request=key=>{calls.push(key);active++;peak=Math.max(peak,active);return new Promise(resolve=>pending.push(()=>{active--;resolve(true)}))}
  const loader=new EffectResourcePreloader(request,()=>request('cards'))
  const first=loader.prepare();assert.equal(loader.prepare(),first,'concurrent preload shares one request')
  while(pending.length){pending.shift()();await flush()}
  assert.equal(await first,true);assert.equal(peak,2,'at most two assets groups decode concurrently')
  assert.deepEqual(calls.slice().sort(),['cards',...APPROVED_PLAY_EFFECT_KEYS].sort())
  await loader.prepare();assert.equal(calls.length,11,'warm preload never repeats loads')
  let fail=true;const retries=[]
  const retry=new EffectResourcePreloader(async key=>{retries.push(key);return key!==APPROVED_PLAY_EFFECT_KEYS[0]||!fail},async()=>true)
  assert.equal(await retry.prepare(),false,'incomplete preload cannot advertise readiness')
  fail=false;assert.equal(await retry.prepare(),true);assert.equal(retries.length,11,'retry only requests the failed renderer')
  const waits=[];let started=0
  const late=new EffectResourcePreloader(()=>{started++;return new Promise(resolve=>waits.push(resolve))},()=>{started++;return new Promise(resolve=>waits.push(resolve))})
  const loading=late.prepare();late.dispose();waits.forEach(resolve=>resolve(true));assert.equal(await loading,false);assert.equal(started,2,'dispose does not start additional work')
  for(const file of ['scenes/GameScene','scenes/TableSceneNodes','scenes/TableSceneLayout','effects/EffectController','effects/EffectPlaybackCoordinator','development/ProgramEffectsPreview']) {
    const source=fs.readFileSync(path.join(root,'assets/scripts',file+'.ts'),'utf8')
    assert.doesNotMatch(source,/skipEffectButton|SkipEffectButton|跳过动画|skipAll|skipMajor|impactTail/,'manual and priority skipping removed end to end')
  }
  console.log('PASS complete preload coverage, concurrency, deduplication, retry, disposal and retired skip paths')
})().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>clearTimeout(watchdog))
