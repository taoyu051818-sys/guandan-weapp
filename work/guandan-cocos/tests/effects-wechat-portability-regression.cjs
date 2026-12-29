const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto')
const { createAuthoredHarness } = require('./support/authored-cocos-harness.cjs')
const { createBuiltRuntime } = require('./support/cocos-built-runtime.cjs')
const root = path.resolve(__dirname, '..'), h = createAuthoredHarness(root), cc = h.cc
// Source and delivered SystemJS code must work without either DOM cancellation global.
global.AbortController = undefined; global.AbortSignal = undefined
class Asset { isValid = true; refCount = 0; addRef () { this.refCount++; return this }; decRef () { this.refCount--; return this }; destroy () { this.isValid = false } }
class Texture2D extends Asset {
  static PixelFormat = { RGBA8888: 35 }; static Filter = { LINEAR: 2 }
  reset (o) { Object.assign(this, o) }; setFilters () {}; uploadData (bytes) { assert.equal(bytes.length, this.width*this.height*4); this.pixels = bytes }
}
cc.Texture2D = Texture2D; cc.JsonAsset = class extends Asset {}; cc.Material = class extends Asset {}
cc.Rect = class { constructor (x,y,width,height) { Object.assign(this,{x,y,width,height}) } }
cc.Size = class { constructor (width,height) { Object.assign(this,{width,height}) } }; cc.Vec2 = class { constructor (x,y) { Object.assign(this,{x,y}) } }
cc.SpriteFrame.prototype.reset = function (info) { this.info = info }
cc.SpriteFrame.prototype.destroy = function () { this.isValid = false }
cc.cclegacy = { _RF: { push () {}, pop () {} } }
let requests = 0, hold = false; const delayed = [], textures = new Map()
const bundle = { load (resource, Type, done) {
  requests++
  if (hold) { delayed.push(done); return }
  try {
    let asset
    if (Type === cc.JsonAsset) { asset = new Type(); asset.json = JSON.parse(fs.readFileSync(path.join(root,'assets/game-assets',resource+'.json'))) }
    else if (Type === cc.Texture2D) {
      const bytes = fs.readFileSync(path.join(root,'assets/game-assets',resource.replace(/\/texture$/,'.png')))
      if (!textures.has(resource)) { asset = new Type(); asset.reset({width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20)}); textures.set(resource,asset) }
      asset = textures.get(resource)
    } else { assert(Type === cc.Material); asset = new Type() }
    done(null, asset)
  } catch (error) { done(error, null) }
} }
cc.assetManager = { getBundle: () => bundle }
const built = process.argv.includes('--require-build')
if (built) cc.Component = function Component () { this.enabled = true }
const loader = built ? createBuiltRuntime('wechatgame', { cc }) : null
const load = name => loader ? loader.get(name) : h.load(path.join(root, 'assets/scripts', name === 'GameAssetLoader' ? 'services' : 'effects', name+'.ts'))
const { GameAssetLoadController, loadGameAssetAsync } = load('GameAssetLoader')
const { EffectAssetCatalog } = load('EffectAssetCatalog')
const { EffectProfileResolver } = load('EffectProfileResolver')
const { EffectRendererRegistry } = load('EffectRendererRegistry')
const { APPROVED_PLAY_EFFECT_KEYS } = load('AuthoredEffectPolicy')
const { PlayType } = h.load(path.join(root,'assets/scripts/core/generated.ts'))
const cases = [['SevenBomb','Bomb',7], ['TripleWithPair', 'TripleWithPair', 5], ['Straight','Straight',5], ['StraightFlush','StraightFlush',5], ['FourBomb','Bomb',4], ['Plate','Plate',6], ['Tube','Tube',6], ['SixBombFireball','Bomb',6], ['Bomb05','Bomb',5]]
const tick = async () => { for(let i=0;i<15;i++) await Promise.resolve() }
;(async () => {
  const cancelled = new GameAssetLoadController(); let count=0; const removed=()=>count+=10
  cancelled.signal.addEventListener('abort',()=>{count++;cancelled.abort()},{once:true}); cancelled.signal.addEventListener('abort',removed);cancelled.signal.removeEventListener('abort',removed)
  cancelled.abort();cancelled.abort();assert(cancelled.signal.aborted);assert.equal(count,1)
  await assert.rejects(loadGameAssetAsync('never',cc.JsonAsset,{signal:cancelled.signal}),e=>e.code==='ASSET_LOAD_CANCELLED');assert.equal(requests,0)
  hold=true;const pendingControl=new GameAssetLoadController();const pending=loadGameAssetAsync('delayed',cc.JsonAsset,{signal:pendingControl.signal});await tick();pendingControl.abort()
  await assert.rejects(pending,e=>e.code==='ASSET_LOAD_CANCELLED');delayed.splice(0).forEach(done=>done(null,new cc.JsonAsset()));hold=false
  const resolver=new EffectProfileResolver(), catalog=new EffectAssetCatalog()
  // Warm all production renderer caches before any action, including the compiled WeChat target.
  const { EffectController }=load('EffectController')
  const owner=new EffectController(), warm=h.context('full');owner.node=new cc.Node('PreloadOwner')
  owner.setup(warm.roots.tableRoot,warm.roots.flightRoot,warm.roots.topRoot,()=>{},()=>{})
  owner.configure('full',false)
  assert.equal(await owner.preloadResources(),true,'every registered effect and card asset preloaded')
  const warmRequests=requests, warmNodes=h.nodes.size
  for(const [,type,n] of cases){
    const action={type:PlayType[type],cards:Array.from({length:n},(_,i)=>({id:String(i),rank:3,suit:'spade'}))}
    assert.equal(await owner.preparePlayImpact(resolver.resolve(action,'full'),{action},false),true)
  }
  assert.equal(requests,warmRequests,'first use of every effect issues zero new asset loads')
  assert.equal(h.nodes.size,warmNodes,'preloading never allocates playback nodes')
  owner.onDestroy();owner.node.destroy();warm.roots.topRoot.destroy();h.flush()
  console.log('PASS',built?'built':'source','all ten effect keys preloaded; every program effect first use is warm')
  for(const [name,type,n] of cases) for(const quality of ['full','reduced','off']) {
    const Renderer=load(name+'EffectRenderer')[name+'EffectRenderer'], renderer=new Renderer(), registry=new EffectRendererRegistry(APPROVED_PLAY_EFFECT_KEYS)
    const action={type:PlayType[type],cards:Array.from({length:n},(_,i)=>({id:String(i),rank:3,suit:'spade'}))}
    const c=h.context(quality);c.assets=catalog;c.profile=resolver.resolve(action,quality);c.event={action};c.targetWorldPosition=new cc.Vec3(25,-30)
    const feedback=[]
    c.services={...c.services,playSound:x=>feedback.push(['sound',x]),vibrate:x=>feedback.push(['haptic',x]),notifyImpact:()=>feedback.push(['impact'])}
    const key=resolver.resolve(action,'full').key;registry.register(key,renderer)
    const loaded=await registry.prepare(c)
    assert.equal(loaded,quality!=='off',`${name} ${quality} prepare: ${JSON.stringify(c.errors)}`)
    const requestCount=requests;await registry.prepare(c);assert.equal(requests,requestCount,'warm cache')
    const handle=registry.render(c)
    if(quality==='off')assert.equal(handle.finishReason,'quality-off')
    else {
      assert(handle.isActive,`${name} ${quality} actual render: ${JSON.stringify(c.errors)}`)
      h.tick(1000/30*10)
      const content=c.roots.topRoot.children[0]?.children[0];assert(content?.children.some(n=>n.activeInHierarchy&&n.getComponent(cc.Sprite)?.spriteFrame),'rendered artwork at F10')
      if(name==='Bomb05') {
        const particles=content.children.filter(n=>/^(SMALL|MAIN)_\d+_ELLIPSE$/.test(n.name));assert.equal(particles.length,0,'V07 removes all extra ellipse particles')
        assert.equal(content.children.length,quality==='full'?18:3,'V07 full/reduced layer budget')
        assert.equal(feedback.filter(row=>row[0]==='sound').length,1,'exactly one impact sound')
        assert.equal(feedback.filter(row=>row[0]==='impact').length,1,'exactly one impact notification')
      }
      if(quality==='full') {
        const overlapping=registry.render(c);assert(overlapping.isActive)
        let samples=0
        while(handle.isActive&&samples++<600)h.tick(1000/60)
        assert.equal(handle.finishReason,'completed',name+' first instance plays its full timeline')
        assert(overlapping.isActive,name+' first cleanup cannot stop the later instance')
        while(overlapping.isActive&&samples++<1200)h.tick(1000/60)
        assert.equal(overlapping.finishReason,'completed',name+' overlapping instance also completes')
      } else handle.cancel('destroyed')
      assert.equal(c.nodePool.activeCount,0);h.tick(2000);assert.equal(c.roots.topRoot.children.length,0)
    }
    registry.clear('destroyed');c.nodePool.clear();c.roots.topRoot.destroy();h.flush();assert.deepEqual(c.errors,[])
    // Cancellation during the real default loader settles and cannot revive playback.
    if(quality==='full') {
      hold=true;const r=new Renderer(), wait=r.prepare(c);await tick();r.dispose();assert.equal(await wait,false)
      delayed.splice(0).forEach(done=>done(null,new cc.JsonAsset()));hold=false;assert.equal(r.render(c).finishReason,'unavailable')
    }
    console.log('PASS',built?'built':'source',name,quality,'without DOM cancellation globals')
  }
  for(const t of textures.values())assert.equal(t.refCount,0,'all shared texture references released')
  for(const entry of catalog.list().filter(e=>e.id.startsWith('five-bomb-v7.')))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,entry.source.path))).digest('hex'),entry.sha256)
  assert.equal(resolver.resolve({type:PlayType.Straight,cards:Array(5).fill({})},'full').key,'straight-v2','five cards alone must not dispatch Bomb05')
  console.log('PASS default asset loader cancellation, 9 production renderers, 3 qualities, recovery cleanup, shared resource ownership and five-bomb hashes')
})().catch(error=>{console.error(error);process.exitCode=1})
