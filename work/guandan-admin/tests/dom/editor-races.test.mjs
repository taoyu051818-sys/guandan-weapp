import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { JSDOM } from 'jsdom'
import { renderAnnouncements } from '../../src/announcements.js'
import { renderFeedback } from '../../src/feedback.js'

async function setup (t, feedback) {
  const { window } = new JSDOM('<main></main>')
  globalThis.document = window.document
  t.after(() => { window.close(); delete globalThis.document })
  const host = document.querySelector('main')
  const items = ['A', 'B'].map(id => ({ id, title: id, content: id + ' body', status: feedback ? 'open' : 'draft',
    category: 'bug', version: 1, createdAt: 1, updatedAt: 1, replies: [] }))
  let dirty = false, reload
  const requests = []
  const response = { items, page: 1, pageSize: 2, total: 3 }
  const render = feedback ? renderFeedback : renderAnnouncements
  render(host, {
    isCurrent: () => true, canLeave: async () => true, setDirty: v => { dirty = v }, announce () {},
    api: { request (url, options) {
      if (!options) return url.includes('pageSize=50') && reload ? reload.promise : response
      const pending = Promise.withResolvers()
      requests.push(pending)
      return pending.promise
    } },
  })
  await tick()
  const click = async node => { assert.ok(node); node.click(); await tick() }
  const button = label => click([...host.querySelectorAll('button')].find(b => b.textContent.startsWith(label)))
  const select = id => click(host.querySelector('[data-id="' + id + '"]'))
  const input = text => {
    const area = host.querySelector('textarea')
    area.value = text
    area.dispatchEvent(new window.Event('input', { bubbles: true }))
  }
  const submit = async () => {
    host.querySelector('form').requestSubmit()
    await tick()
    return requests.at(-1)
  }
  const success = async (request, i = 0) => {
    request.resolve({ [feedback ? 'feedback' : 'announcement']: { ...items[i], version: 2 } })
    await tick()
  }
  const snapshot = () => [host.querySelector('[aria-pressed="true"]')?.dataset.id, host.querySelector('textarea')?.value, dirty]
  const conflict = async () => {
    const pending = await submit()
    pending.reject(Object.assign(new Error('conflict'), { status: 409 }))
    await tick()
    reload = Promise.withResolvers()
    await button('载入最新版本')
    return () => reload.resolve(response)
  }
  return { host, select, input, submit, button, success, snapshot, conflict }
}

for (const feedback of [false, true]) {
  const kind = feedback ? 'feedback' : 'announcement'
  for (const target of ['B', 'A']) test(kind + ' ignores old save after opening ' + target, async t => {
    const ui = await setup(t, feedback)
    await ui.select('A')
    ui.input('first')
    const first = await ui.submit()
    await ui.select(target)
    ui.input('unsaved')
    await ui.success(first)
    assert.deepEqual(ui.snapshot(), [target, 'unsaved', true])
  })
  test(kind + ' preserves another draft across a failed save', async t => {
    const ui = await setup(t, feedback)
    await ui.select('A')
    ui.input('first')
    const pending = await ui.submit()
    await ui.select('B')
    ui.input('unsaved')
    pending.reject(new Error('offline'))
    await tick()
    assert.deepEqual(ui.snapshot(), ['B', 'unsaved', true])
    assert.equal(ui.host.querySelector('form [role=alert]').hidden, true)
  })
  for (const change of ['switch', 'input', 'page']) test(kind + ' ignores stale 409 reload on ' + change, async t => {
    const ui = await setup(t, feedback)
    await ui.select('A')
    ui.input('first')
    const finish = await ui.conflict()
    if (change === 'switch') await ui.select('B')
    if (change === 'page') await ui.button('下一页')
    else ui.input('changed during conflict')
    const before = ui.snapshot()
    finish()
    await tick()
    assert.deepEqual(ui.snapshot(), before)
  })
}
test('creating a second unsaved announcement invalidates the first editor', async t => {
  const ui = await setup(t, false)
  await ui.button('新建公告')
  ui.host.querySelector('#announcement-title').value = 'one'
  ui.input('first')
  const first = await ui.submit()
  await ui.button('新建公告')
  ui.input('second')
  await ui.success(first)
  assert.deepEqual(ui.snapshot(), [undefined, 'second', true])
})
test('two replies acknowledged in reverse order leave the latest feedback open', async t => {
  const ui = await setup(t, true)
  await ui.select('A')
  ui.input('first')
  const first = await ui.submit()
  await ui.select('B')
  ui.input('second')
  const second = await ui.submit()
  await ui.success(second, 1)
  assert.deepEqual(ui.snapshot(), ['B', '', false])
  ui.input('third')
  await ui.success(first)
  assert.deepEqual(ui.snapshot(), ['B', 'third', true])
})
