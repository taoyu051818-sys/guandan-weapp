const assert = require('node:assert/strict'), path = require('node:path')
const root = path.resolve(__dirname, '..')
const h = require('./support/authored-cocos-harness.cjs').createAuthoredHarness(root), cc = h.cc
const load = name => h.load(path.join(root, 'assets/scripts/effects', name + '.ts'))
const { EffectMotionMixer } = load('EffectMotionMixer')
const mixer = new EffectMotionMixer(), node = new cc.Node('Reaction')
node.setPosition(10, 20); node.setScale(2, 3); node.angle = 4
const a = mixer.acquire(node), b = mixer.acquire(node)
a.motion.position.x = 5; a.motion.scale.x = 1.5; a.motion.angle = 3; a.update()
b.motion.position.y = 7; b.motion.angle = -2; b.update()
assert.deepEqual([node.position.x,node.position.y,node.scale.x,node.angle],[15,27,3,5])
a.release();assert.deepEqual([node.position.x,node.position.y,node.scale.x,node.angle],[10,27,2,2], 'one release preserves other contribution')
a.motion.position.x = 900;a.update();assert.equal(node.position.x,10,'late updates cannot revive a released channel')
b.release();b.release();assert.deepEqual([node.position.x,node.position.y,node.scale.x,node.scale.y,node.angle],[10,20,2,3,4],'last release restores stable origin without drift')
assert(!h.stopped.includes(node),'shared transform must not be the tween cancellation target')
// Drive the production services with separate tween targets and finish each sequence independently.
const sequences=[]
cc.tween=target=>{
 const sequence={target,steps:[],delay(){return this},to(seconds,props,options){this.steps.push({seconds,props,options});return this},call(fn){this.finish=fn;return this},start(){sequences.push(this);return this}}
 return sequence
}
const advance = (sequence,index) => {const step=sequence.steps[index];Object.assign(sequence.target,step.props);step.options?.onUpdate?.()}
const { CardBlastReaction } = load('CardBlastReaction')
const service = new CardBlastReaction(), card = new cc.Node('CardReaction'), targets=[{key:'card:1',node:card}]
const first=service.play(targets,{strength:'strong',impactWorldPosition:new cc.Vec3()})
advance(sequences[0],0)
const second=service.play(targets,{strength:'light',impactWorldPosition:new cc.Vec3()})
assert(first.isActive&&second.isActive);assert.equal(sequences.length,2)
advance(sequences[1],0);advance(sequences[0],1);sequences[0].finish()
assert.equal(first.finishReason,'completed');assert(second.isActive);assert(card.position.y>0,'first cleanup preserves second blast')
advance(sequences[1],1);sequences[1].finish()
assert.equal(second.finishReason,'completed');assert.equal(card.position.y,0);assert.equal(card.angle,0);assert.equal(card.scale.x,1)
const { EffectController }=load('EffectController'), owner=new EffectController()
owner.node=new cc.Node('Controller');owner.tableRoot=new cc.Node('Table');owner.tableRoot.setPosition(12,21)
const oldCount=sequences.length, shake1=owner.playShake('strong');advance(sequences[oldCount],0)
const shake2=owner.playShake('medium');advance(sequences[oldCount+1],0)
assert(shake1.isActive&&shake2.isActive)
advance(sequences[oldCount],4);sequences[oldCount].finish();assert(shake2.isActive)
assert.notEqual(owner.tableRoot.position.x,12,'first shake cannot reset a second running shake')
advance(sequences[oldCount+1],4);sequences[oldCount+1].finish()
assert.equal(shake2.finishReason,'completed');assert.deepEqual([owner.tableRoot.position.x,owner.tableRoot.position.y],[12,21])
console.log('PASS concurrent card feedback and table shake: independent completion, one transform writer, no replacement or origin drift')
