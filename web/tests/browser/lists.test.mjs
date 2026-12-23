import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, open, sample, until } from './fixture.mjs'

let chrome
before(async () => { chrome = await browser() })
after(async () => { await chrome?.close() })

async function rules(t) {
  const orders = []
  const app = await open(chrome, {
    profile: sample(1000),
    rpc(method, args, profile) {
      if (method !== 'config_save') return
      const order = args.ops[0].ids
      orders.push(order)
      const byId = new Map(profile.items.map(row => [row.id, row]))
      profile.items = [...profile.items.filter(x => x.kind !== 'route_rule'), ...order.map(id => byId.get(id))]
      profile.revision = 'updated-' + orders.length
      return { revision: profile.revision, saved: true }
    },
  })
  t.after(() => app.close())
  await app.go('rules')
  await app.page.locator('tbody tr[data-value=id0]').waitFor()
  return { page: app.page, orders }
}

test('1,000 rules: search covers offscreen items and never edits a hidden selection', async t => {
  const { page } = await rules(t)
  const rows = page.locator('tbody tr[data-value]')
  assert.ok(await rows.count() < 80)
  await rows.nth(3).click()
  const edit = page.getByRole('button', { name: '编辑选中的规则', exact: true })
  assert.equal(await edit.isEnabled(), true)
  const search = page.getByRole('searchbox', { name: '搜索规则' })
  await search.fill('ITEM-999')
  await page.locator('[title="item-999.test"]').waitFor()
  assert.equal(await edit.isEnabled(), false)
  assert.equal(await rows.count(), 0)
  const match = page.locator('tbody tr')
  assert.equal(await match.count(), 1)
  await match.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await search.clear()
  await rows.first().waitFor()
})

test('1,000 rules: native page scroll, stable height, complete pointer reorder', async t => {
  const { page, orders } = await rules(t)
  const height = await page.evaluate(() => document.body.scrollHeight)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await page.locator('[title="item-999.test"]').waitFor()
  assert.ok(Math.abs(height - await page.evaluate(() => document.body.scrollHeight)) <= 2)
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2))
  await page.locator('[title="item-500.test"]').waitFor()
  const source = page.locator('tbody tr[data-value]').nth(10)
  const from = Number((await source.getAttribute('data-value')).slice(2))
  const box = await source.boundingBox()
  const x = box.x + 130, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 14, { steps: 3 })
  await page.locator('[data-slot=sortable][data-dragging=true]').waitFor()
  await page.mouse.move(x, y + 3 * box.height, { steps: 10 })
  await delay(100)
  await page.mouse.up()
  await until(() => orders.length > 0)
  const expected = Array.from({ length: 1000 }, (_, i) => 'id' + i)
  expected.splice(from + 3, 0, ...expected.splice(from, 1))
  assert.deepEqual(orders[0], expected)
})

test('keyboard dnd keeps the full rule order', async t => {
  const { page, orders } = await rules(t)
  await page.locator('tbody tr[data-value=id1]').focus()
  await page.keyboard.press('Space')
  await page.locator('[data-slot=sortable][data-dragging=true]').waitFor()
  await page.keyboard.press('ArrowDown')
  await delay(125)
  await page.keyboard.press('Space')
  await until(() => orders.length === 1)
  assert.deepEqual(orders[0].slice(0, 4), ['id0', 'id2', 'id1', 'id3'])
  assert.equal(orders[0].length, 1000)
})

test('1,000 nodes: first and last cards, add button and menus survive resize', async t => {
  const { page, go, close } = await open(chrome, { profile: sample(1000, 'outbound') })
  t.after(close)
  await go('policy')
  await page.locator('[title="item-0"]').waitFor()
  assert.ok(await page.locator('[title^="item-"]').count() < 150)
  for (const width of [1440, 390, 960]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForTimeout(90)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const last = page.locator('[title="item-999"]')
    await last.waitFor()
    await page.getByRole('button', { name: '添加节点', exact: true }).waitFor()
    await last.click({ button: 'right' })
    await page.getByRole('menu').waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'hidden' })
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.locator('[title="item-0"]').waitFor()
  }
})
