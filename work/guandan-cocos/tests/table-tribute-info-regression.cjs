const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('./support/typescript.cjs').loadTypeScript()
const root = path.resolve(__dirname, '../assets/scripts')
const labels = [], motions = [], cancelled = []
class Graphics {
  rect () {} roundRect () {} fill () {} stroke () {} moveTo () {} lineTo () {}
}
class Node {
  constructor (name) { this.name = name }
  addComponent (Type) { return (this[Type.name] = new Type()) }
  getComponent (Type) { return this[Type.name] }
  setPosition (v) { this.position = v }
  setScale (v) { this.scale = v }
  destroy () { this.destroyed = true }
}
class UITransform { setContentSize () {} }
const tween = node => ({ delay () { return this }, to () { return this }, start () { motions.push(node) } })
class Vec3 { constructor (x, y, z) { Object.assign(this, { x, y, z }) } }
const load = file => {
  const module = { exports: {} }
  const source = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText
  new Function('require', 'module', 'exports', source)(id => {
    if (id === 'cc') return { Vec3, Node, Graphics, UITransform, tween, Tween: { stopAllByTarget (node) { cancelled.push(node) } }, Color: class {} }
    if (id === './TableGameHudFoundation') return { createTableHudLabel: (parent, name) => {
      const label = { name, node: { parent, active: false, setPosition (v) { this.position = v }, setScale (v) { this.scale = v }, destroy () { this.destroyed = true } } }
      labels.push(label); return label
    } }
    return load(path.resolve(path.dirname(file), id + '.ts'))
  }, module, module.exports)
  return module.exports
}
const { tributeInfoText, TableTributeInfoView, publicTributeRows } = load(path.join(root, 'ui/TableTributeInfoView.ts'))
const { tableButtonWidth, TABLE_BUTTON_HEIGHT } = load(path.join(root, 'ui/TableButtonMetrics.ts'))
const { resolveTableHudFrameLayout, TABLE_HUD_TURN_OPERATION_ANCHORS } = load(path.join(root, 'ui/TableHudLayoutPolicy.ts'))
const players = { p1: { name: '甲' }, p2: { name: '乙' }, p3: { name: '丙' }, p4: { name: '丁' } }
const tribute = { phase: 'tributing', isAntiTribute: false, actions: [{ from: 'p1', to: 'p2' }, { from: 'p3', to: 'p4' }] }
assert.equal(tributeInfoText(tribute, players, 'tribute'), '进贡阶段\n甲 给 乙\n丙 给 丁')
assert.equal(tributeInfoText({ ...tribute, phase: 'returning' }, players, 'tribute'), '还牌阶段\n乙 给 甲\n丁 给 丙')
assert.equal(tributeInfoText(tribute, players, 'playing'), '')
assert.equal(tributeInfoText({ ...tribute, isAntiTribute: true }, players, 'tribute'), '抗贡成立')
const view = new TableTributeInfoView()
view.mount({})
view.render(tributeInfoText(tribute, players, 'tribute'))
assert.equal(labels[0].node.active, true)
for (const height of [589, 720]) {
  const layout = resolveTableHudFrameLayout({ viewport: { width: 1280, height }, backSize: { width: 134.4, height: 69.6 }, roundSize: { width: 240, height: 84 }, seatSize: { width: 280, height: 100 }, suitSize: { width: 480, height: 69.6 }, toolbarSize: { width: 460, height: 69.6 } })
  view.layout(layout.seats.top)
  const node = labels[0].node
  assert.equal(node.position.x, layout.seats.top.x)
  assert.ok(node.position.y + 39 * node.scale.y < layout.seats.top.y - 42 * node.scale.y, 'tribute text is below the partner name')
  const button = TABLE_HUD_TURN_OPERATION_ANCHORS.bottom
  const clearsX = Math.abs(node.position.x - button.x) > 120 * node.scale.x + tableButtonWidth('确认贡牌') / 2
  const clearsY = Math.abs(node.position.y - button.y) > 39 * node.scale.y + TABLE_BUTTON_HEIGHT / 2
  assert.ok(clearsX || clearsY, 'tribute text rectangle does not intersect the tribute submit button')
}
view.render(''); assert.equal(labels[0].node.active, false)
const notice = { until: Date.now() + 3000, players, animate: true, tribute: { ...tribute, phase: 'returning',
  actions: tribute.actions.map((a, i) => ({ ...a, card: { suit: 'spade', rank: i ? 'K' : 'A' }, returnCard: { suit: 'heart', rank: i ? 9 : 3 } })) } }
assert.deepEqual(publicTributeRows({ ...notice, tribute }), [])
view.render('还牌阶段', notice)
view.render('还牌阶段', notice)
assert.equal(motions.length, 2, 'relayout never replays a public exchange')
assert.deepEqual(labels.filter(l => l.name === 'CardFace').map(l => l.string), ['黑桃\nA', '黑桃\nK'])
const back = { ...notice, until: notice.until + 3000, animate: false, tribute: { ...notice.tribute, phase: 'done' } }
view.render('贡还完成', back)
assert.equal(motions.length, 2, 'visual-off retains public cards without motion')
assert.deepEqual(cancelled, motions)
assert.deepEqual(labels.filter(l => l.name === 'Giver').slice(-2).map(l => l.string), ['乙', '丁'])
assert.deepEqual(labels.filter(l => l.name === 'CardFace').slice(-2).map(l => l.string), ['红桃\n3', '红桃\n9'])
view.render('贡还完成', { ...back, until: Date.now() - 1 })
assert.equal(view.panel, null)
back.tribute.actions[1].returnCard = null
assert.deepEqual(publicTributeRows(back), [], 'partial double returns never reveal a private selection')
view.dispose(); assert.equal(labels[0].node.destroyed, true)
console.log('Tribute info: direction, phase, partner anchor and button separation passed')
