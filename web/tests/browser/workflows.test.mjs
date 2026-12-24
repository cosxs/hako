import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { browser, open, sample, until } from './fixture.mjs'

let chrome
before(async () => { chrome = await browser() })
after(async () => { await chrome?.close() })

async function visit(t, name, options) {
  const app = await open(chrome, options)
  t.after(() => app.close())
  await app.go(name)
  return app
}

const saveButton = page => page.getByRole('button', { name: '保存', exact: true })
const writes = calls => calls.filter(c => c.method === 'config_save')
const reconnect = async page => {
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await delay(50)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await delay(250)
}

test('logs: an unrelated revision and focus do not discard an unsaved value', async t => {
  const { page, profile } = await visit(t, 'logs')
  const days = page.locator('#logs-days')
  await days.fill('29')
  profile.revision = 'v2'
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await delay(350)
  assert.equal(await days.inputValue(), '29')
})

test('NTP: a reconnect during an edit preserves the original base and input', async t => {
  const { page, profile } = await visit(t, 'core')
  await page.getByRole('tab', { name: 'NTP' }).click()
  const field = page.locator('#ntp-interval')
  await field.fill('39')
  profile.revision = 'v2'
  await reconnect(page)
  assert.equal(await field.inputValue(), '39')
})

test('NTP: a rejected stale revision can be safely reconciled after an unrelated edit', async t => {
  const { page, profile, calls } = await visit(t, 'core', {
    rpc(method, args, data) {
      if (method !== 'config_save') return
      if (args.revision !== data.revision) return { error: 'revision_conflict', revision: data.revision }
      data.revision = 'v3'
      data.items.find(x => x.kind === 'ntp').value.interval = args.ops[0].value.interval
      return { saved: true, revision: 'v3', desired_generation: 3 }
    },
  })
  await page.getByRole('tab', { name: 'NTP' }).click()
  const field = page.locator('#ntp-interval')
  await field.fill('39')
  profile.revision = 'v2'
  await saveButton(page).click()
  await until(() => writes(calls).length >= 1)
  await delay(450)
  if (writes(calls).length === 1) await saveButton(page).click()
  await until(() => writes(calls).length === 2)
  assert.deepEqual(writes(calls).map(c => c.args.revision), ['v1', 'v2'])
  assert.equal(profile.items.find(x => x.kind === 'ntp').value.interval, '39m')
  assert.equal(await field.inputValue(), '39')
})

test('NTP: overlapping changes are never silently replayed', async t => {
  const { page, profile, calls } = await visit(t, 'core', {
    rpc(method) {
      if (method === 'config_save') return { error: 'revision_conflict', revision: 'v2' }
    },
  })
  await page.getByRole('tab', { name: 'NTP' }).click()
  const field = page.locator('#ntp-interval')
  await field.fill('39')
  profile.revision = 'v2'
  profile.items.find(x => x.kind === 'ntp').value.interval = '50m'
  await saveButton(page).click()
  await until(() => writes(calls).length === 1)
  await delay(450)
  assert.equal(writes(calls).length, 1)
  assert.equal(await field.inputValue(), '39')
  assert.equal(profile.items.find(x => x.kind === 'ntp').value.interval, '50m')
})

test('consecutive rule toggles wait for the next writable snapshot', async t => {
  const { page, calls } = await visit(t, 'rules', {
    profile: sample(2),
    async rpc(method, args, profile) {
      if (method === 'config_read' && args.scope === 'profile' && profile.revision !== 'v1') await delay(850)
      if (method !== 'config_save') return
      if (args.revision !== profile.revision) return { error: 'revision_conflict' }
      const op = args.ops[0]
      profile.items.find(x => x.id === op.id).extra.enabled = op.extra.enabled
      profile.revision = profile.revision === 'v1' ? 'v2' : 'v3'
      return { saved: true, revision: profile.revision }
    },
  })
  const boxes = page.locator('tbody [role=checkbox]')
  await boxes.first().click()
  await delay(180)
  await boxes.nth(1).click()
  await until(() => writes(calls).length === 2)
  assert.deepEqual(writes(calls).map(c => c.args.revision), ['v1', 'v2'])
  await until(async () => await boxes.nth(1).getAttribute('aria-checked') === 'false')
})

test('batch latency is limited to four workers and refreshes outbounds once', async t => {
  const profile = sample(20, 'group')
  const groups = Object.fromEntries(Object.keys(profile.groups.members).map(tag => [tag, { type: 'selector', now: 'DIRECT', all: ['DIRECT'] }]))
  let active = 0, peak = 0, finished = 0
  const { page, calls } = await visit(t, 'policy', {
    profile,
    async rpc(method) {
      if (method === 'outbounds') return { available: true, groups, delays: {}, names: Object.keys(groups) }
      if (method !== 'delay') return
      peak = Math.max(peak, ++active)
      await delay(100 + active * 15)
      active--
      finished++
      return { result: true, delays: { DIRECT: 31 } }
    },
  })
  await page.locator('[title="item-19"]').waitFor()
  await until(() => calls.some(c => c.method === 'outbounds'))
  assert.equal(calls.filter(c => c.method === 'outbounds').length, 1)
  const start = calls.length
  await page.getByRole('button', { name: '测试全部', exact: true }).last().click()
  await until(() => finished === 20)
  await delay(200)
  assert.ok(peak > 0 && peak <= 4, 'peak ' + peak)
  assert.equal(calls.slice(start).filter(c => c.method === 'outbounds').length, 1)
  assert.equal(calls.filter(c => c.method === 'config_read' && c.args.scope === 'groups').length, 0)
})

test('only activity switches outbound mode and it never polls events or reads the Mixed listener', async t => {
  const profile = sample()
  profile.inbounds.push({ kind: 'inbound', id: 'm', value: { type: 'mixed', tag: 'Local', listen_port: 7890 }, extra: { enabled: true } })
  profile.items.push(
    { kind: 'outbound', id: 'global', value: { type: 'selector', tag: 'Global', outbounds: ['DIRECT'] }, extra: { enabled: true, hidden: true } },
    { kind: 'route_rule', id: 'global-rule', value: { clash_mode: 'Global', outbound: 'Global' }, extra: { enabled: true } },
  )
  let mode = 'Rule'
  const { page, calls, go } = await visit(t, 'activity', {
    profile,
    rpc(method, args) {
      if (method === 'status') return {
        enabled: true, running: true, apply_state: 'applied', profile_title: '默认配置',
        core: { installed: true, supported: true }, clash_api: { mode, modes: ['Rule', 'Direct', 'Global'] },
      }
      if (method === 'mode_set') {
        mode = args.mode
        return { saved: true }
      }
    },
  })
  const tabs = page.getByRole('tablist', { name: '出站模式' })
  const global = tabs.getByRole('tab', { name: '全局代理' })
  await page.locator('main').getByText('运行中', { exact: true }).waitFor()
  assert.equal(await page.locator('[data-slot="sidebar-footer"]').count(), 0)
  await global.click()
  await until(async () => await global.getAttribute('aria-selected') === 'true')
  assert.equal(calls.filter(c => c.method === 'mode_set').length, 1)
  assert.equal(calls.some(c => c.method === 'events' || (c.method === 'config_read' && c.args.scope === 'inbound')), false)
  assert.equal(await page.getByRole('button', { name: '代理端口' }).count(), 0)
  await go('policy')
  await page.locator('[title="Global"]').waitFor()
  assert.equal(await page.getByRole('tab', { name: '全局代理' }).count(), 0)
  await go('takeover')
  await page.locator('[title="Local"]').click()
  await page.getByRole('menuitem', { name: '停用入站' }).waitFor()
})

test('speed cards use the resident 60-second window immediately and refresh both rates together', async t => {
  const history = { up: Array(60).fill(0), down: Array(60).fill(0) }
  history.up[3] = 4194304
  history.up[59] = 2097152
  history.down[59] = 512
  const { page, calls } = await visit(t, 'activity', {
    rpc(method) {
      if (method === 'traffic') return history
    },
  })
  const card = name => page.locator('[data-slot="card"]').filter({ has: page.getByText(name, { exact: true }) })
  const up = card('上传'), down = card('下载')
  const samples = async panel => {
    const path = await panel.locator('[data-slot="chart"] .recharts-area-curve').getAttribute('d')
    return path.match(/[ML]/g).length
  }
  await up.getByText('2.0MB/s', { exact: true }).waitFor()
  assert.equal(await up.getByText(/4\.0\s*MB\/s/).count(), 0)
  const label = await up.getByText('上传', { exact: true }).boundingBox()
  const rate = await up.getByText('2.0MB/s', { exact: true }).boundingBox()
  assert.ok(label.x + label.width < rate.x && label.y < rate.y + rate.height && rate.y < label.y + label.height)
  await down.getByText('512B/s', { exact: true }).waitFor()
  assert.equal(await samples(up), 60)
  history.up[59] = 0
  history.down[59] = 1024
  await up.getByText('0B/s', { exact: true }).waitFor()
  await down.getByText('1.0KB/s', { exact: true }).waitFor()
  const requests = calls.filter(c => c.method === 'traffic')
  assert.ok(requests.length >= 2)
  const elapsed = requests[1].time - requests[0].time
  assert.ok(elapsed >= 850 && elapsed < 1800, 'unexpected sample interval ' + elapsed)
  await page.reload()
  await up.getByText('0B/s', { exact: true }).waitFor()
  assert.equal(await up.getByText(/4\.0\s*MB\/s/).count(), 0)
  assert.equal(await samples(down), 60)
})

test('log cursor follows bytes, survives truncation, clear affects the view only', async t => {
  let content = '起点\n'
  const offsets = []
  const { page } = await visit(t, 'logs', {
    rpc(method, args) {
      if (method !== 'log_read') return
      offsets.push(args.offset)
      const raw = Buffer.from(content)
      return { size: raw.length, content: raw.subarray(args.offset > raw.length ? 0 : args.offset).toString() }
    },
  })
  const log = page.locator('pre')
  await until(async () => (await log.textContent()).includes('起点'))
  content += '增长\n'
  await until(async () => (await log.textContent()).includes('增长'))
  assert.equal(offsets[1], Buffer.byteLength('起点\n'))
  assert.equal(await log.textContent(), content)
  await page.getByRole('button', { name: '清空', exact: true }).click()
  assert.equal(content, '起点\n增长\n')
  await until(async () => !(await log.textContent()).includes('起点'))
  content = '新\n'
  await until(async () => (await log.textContent()) === '新\n')
  assert.equal(await log.textContent(), content)
})

test('desktop sidebar keeps all nine navigation buttons usable when collapsed', async t => {
  const { page } = await visit(t, 'activity')
  const sidebar = page.getByRole('complementary')
  const nav = page.getByRole('navigation', { name: '主导航' })
  const current = nav.locator('[aria-current="page"]')
  assert.equal(await nav.getByRole('button').count(), 9)
  assert.equal(await current.innerText(), '运行状态')
  await page.getByRole('button', { name: '收起侧栏' }).click()
  await until(async () => (await sidebar.boundingBox())?.width === 48)
  assert.equal(await nav.getByRole('button').count(), 9)
  assert.equal(await current.innerText(), '')
  const settings = nav.getByRole('button', { name: '内核设置' })
  await settings.hover()
  await page.mouse.down()
  assert.equal(await settings.evaluate(button => getComputedStyle(button).transform), 'none')
  await page.mouse.up()
  await page.waitForURL('**/#/core')
  assert.equal(await current.getAttribute('aria-label'), '内核设置')
  assert.equal((await sidebar.boundingBox()).width, 48)
  await page.goBack()
  await page.getByRole('heading', { name: '运行状态', level: 1 }).waitFor()
  await page.keyboard.press('Control+b')
  await until(async () => (await sidebar.boundingBox())?.width === 240)
  assert.equal(await current.innerText(), '运行状态')
})

test('mobile drawer closes on navigation, Escape and switch to desktop', async t => {
  const { page } = await visit(t, 'activity', { width: 390 })
  const trigger = page.getByRole('button', { name: '展开侧栏' })
  const drawer = page.getByRole('dialog', { name: '导航菜单' })
  await trigger.click()
  await drawer.getByRole('button', { name: '路由规则' }).click()
  await drawer.waitFor({ state: 'hidden' })
  await page.waitForURL('**/#/rules')
  await trigger.click()
  assert.equal(await drawer.locator('[aria-current="page"]').innerText(), '路由规则')
  await page.keyboard.press('Escape')
  await drawer.waitFor({ state: 'hidden' })
  await trigger.click()
  await drawer.waitFor()
  await page.setViewportSize({ width: 1024, height: 768 })
  await drawer.waitFor({ state: 'hidden' })
  await page.getByRole('navigation', { name: '主导航' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), '')
})

test('390px wide viewport fits all nine pages', async t => {
  const { page, go } = await visit(t, 'activity', { width: 390 })
  for (const name of ['takeover', 'endpoints', 'policy', 'profiles', 'logs', 'settings', 'rules', 'core', 'activity']) {
    const before = await page.locator('main h1').innerText()
    await go(name)
    await until(async () => await page.locator('main h1').innerText() !== before, name + ' navigation')
    await delay(130)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, name)
  }
})

test('status keeps refreshing on mobile without showing apply state or generation in the title', async t => {
  let phase = 'applied'
  const { page, calls } = await visit(t, 'core', {
    width: 390,
    rpc(m, args, profile) {
      if (m === 'status' || m === 'apply_status') {
        const apply_state = phase
        if (m === 'apply_status') phase = 'applied'
        return { running: true, enabled: true, profile_title: '默认配置', apply_state, desired_generation: 2 }
      }
      if (m !== 'config_save') return
      phase = 'checking'
      profile.revision = 'v2'
      profile.items.find(item => item.kind === 'ntp').value.interval = '51m'
      return { saved: true, revision: 'v2' }
    },
  })
  await page.getByRole('tab', { name: 'NTP' }).click()
  await page.locator('#ntp-interval').fill('51')
  assert.equal(calls.filter(c => c.method === 'status').length, 1)
  assert.equal(calls.filter(c => c.method === 'apply_status').length, 0)
  await saveButton(page).click()
  await until(() => calls.some(c => c.method === 'apply_status'))
  const firstProgress = calls.findIndex(c => c.method === 'apply_status')
  await until(() => calls.slice(firstProgress + 1).some(c => c.method === 'status'))
  assert.equal(await page.getByRole('heading', { level: 1, name: '内核设置' }).count(), 1)
  assert.equal(await page.getByText(/已生效|正在检查|· v2/).count(), 0)
  assert.ok(!calls.some(c => ['external_ip', 'latency', 'outbounds'].includes(c.method)))
  assert.equal(await page.locator('#ntp-interval').inputValue(), '51')
})

test('lazy HTTP and DNS tabs preserve validation and independent field edits', async t => {
  const { page, calls } = await visit(t, 'core', {
    rpc(m, args, data) {
      if (m !== 'config_save') return
      data.revision += 'x'
      return { saved: true, revision: data.revision }
    },
  })
  const dialog = page.getByRole('dialog')
  await page.getByRole('tab', { name: 'HTTP 客户端' }).click()
  await page.getByRole('button', { name: '添加 HTTP 客户端' }).click()
  await saveButton(dialog).click()
  await dialog.getByText('请填写名称', { exact: true }).waitFor()
  await dialog.locator('#http-client-tag').fill('test-http')
  await dialog.getByRole('tab', { name: 'TLS' }).click()
  await dialog.getByRole('tab', { name: '基本' }).click()
  assert.equal(await dialog.locator('#http-client-tag').inputValue(), 'test-http')
  await saveButton(dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(writes(calls)[0].args.ops[0].value.tag, 'test-http')
  await page.getByRole('tab', { name: 'DNS', exact: true }).click()
  await page.getByRole('button', { name: '添加 DNS 服务器' }).click()
  await saveButton(dialog).click()
  await dialog.getByText('请填写 DNS 服务器地址').waitFor()
  await dialog.locator('#dns-server-tag').fill('test-dns')
  await dialog.locator('#dns-server-server').fill('192.0.2.53')
  await dialog.getByRole('tab', { name: '拨号字段' }).click()
  await dialog.getByRole('tab', { name: '基础' }).click()
  await saveButton(dialog).click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(writes(calls)[1].args.ops[0].value.server, '192.0.2.53')
  assert.equal(writes(calls)[1].args.revision, 'v1x')
})

test('managed core: failed setup can be retried without a package upload', async t => {
  const core = { installed: false, min_version: '1.15.0-beta.5', arch: 'x86_64', install_error: 'download_failed' }
  const { page, calls } = await visit(t, 'settings', {
    rpc(method, args) {
      if (method === 'status') return { core, apply_state: 'stopped', enabled: false, running: false }
      if (method === 'core_install') {
        assert.deepEqual(args, {})
        Object.assign(core, { installing: true, install_error: null })
        return { task_id: 'repair' }
      }
    },
  })
  await page.getByText('下载或校验失败').waitFor()
  await page.getByRole('button', { name: '重试安装' }).click()
  await page.getByText('正在安装', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '重试安装' }).isDisabled(), true)
  Object.assign(core, { installed: true, supported: true, installing: false, version: core.min_version })
  await page.getByRole('button', { name: '重新安装' }).waitFor()
  await page.getByText('x86_64').waitFor()
  assert.equal(calls.filter(c => c.method === 'core_install').length, 1)
  assert.equal(calls.some(c => c.method === 'core_latest' || c.method === 'core_takeover'), false)
  assert.equal(await page.locator('input[type=file]').count(), 0)
})

function withEndpoints() {
  const profile = sample()
  for (const value of [
    { type: 'wireguard', tag: 'Office', peers: [{ tag: 'East' }, { tag: 'West' }] },
    { type: 'tailscale', tag: 'Mesh' },
  ]) profile.items.push({ id: value.tag, kind: 'endpoint', value, extra: { enabled: true } })
  return profile
}

function saveOK(method, args, data) {
  if (method !== 'config_save') return
  data.revision += 'x'
  return { saved: true, revision: data.revision }
}

test('route.final edits an endpoint option without converting the reference to text', async t => {
  const profile = withEndpoints()
  profile.items.push({ kind: 'route', id: 'route', extra: { enabled: true }, value: { final: 'Office' } })
  const { page, calls } = await visit(t, 'rules', { profile, rpc: saveOK })
  await page.getByRole('tab', { name: '设置' }).click()
  await page.getByLabel('peer', { exact: true }).click()
  await page.getByRole('option', { name: 'West' }).click()
  await saveButton(page).click()
  await until(() => writes(calls).length)
  assert.deepEqual(writes(calls)[0].args.ops[0].value, { final: { tag: 'Office', peer: 'West' } })
})

test('Tailscale DERP servers and dialers stay in the endpoint draft until save', async t => {
  const { page, calls } = await visit(t, 'endpoints', { rpc: saveOK })
  await page.getByRole('button', { name: '添加端点' }).click()
  await page.locator('#endpoint-type').click()
  await page.getByRole('option', { name: 'Tailscale' }).click()
  await page.locator('#ts-tag').fill('Mesh')
  await page.getByRole('tab', { name: 'DERP' }).click()
  await page.getByRole('button', { name: '添加 DERP 服务器' }).click()
  await page.locator('#derp-server').fill('derp.example.com')
  await page.locator('#derp-stun_port').fill('3000')
  await page.getByRole('button', { name: '确定', exact: true }).click()
  await page.locator('#ts-derp_dialer').click()
  await page.getByLabel('bind_interface', { exact: true }).fill('wan')
  await page.getByRole('button', { name: '完成' }).click()
  assert.equal(writes(calls).length, 0)
  await saveButton(page).click()
  await until(() => writes(calls).length)
  const saved = writes(calls)[0].args.ops[0].value
  assert.deepEqual(saved.derp_servers, [{ server: 'derp.example.com', stun_port: 3000 }])
  assert.deepEqual(saved.derp_dialer, { bind_interface: 'wan' })
  assert.equal(saved.wireguard_dialer, undefined)
})

test('selector allows two exit nodes of one endpoint with an object default', async t => {
  const { page, calls } = await visit(t, 'policy', { profile: withEndpoints(), rpc: saveOK })
  await page.getByRole('button', { name: '添加策略组' }).click()
  await page.locator('#group-tag').fill('Select')
  for (const name of ['exit-one', 'exit-two']) {
    await page.getByRole('button', { name: '添加成员' }).click()
    await page.getByRole('menuitem', { name: 'Mesh' }).click()
    await page.getByLabel('exit_node', { exact: true }).last().pressSequentially(name)
  }
  await page.locator('#group-default').click()
  await page.getByRole('option', { name: 'Mesh · exit-two' }).click()
  await saveButton(page).click()
  await until(() => writes(calls).length)
  const group = writes(calls)[0].args.ops[0].value
  assert.deepEqual(group.outbounds, ['exit-one', 'exit-two'].map(exit_node => ({ tag: 'Mesh', exit_node })))
  assert.deepEqual(group.default, group.outbounds[1])
})

test('WireGuard peer tags appear in the table before saving the endpoint', async t => {
  const { page, calls } = await visit(t, 'endpoints', { rpc: saveOK })
  await page.getByRole('button', { name: '添加端点' }).click()
  await page.getByRole('tab', { name: '对等方' }).click()
  await page.getByRole('button', { name: '添加对等方' }).click()
  await page.locator('#peer-tag').fill('East')
  await page.locator('#peer-public_key').fill('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=')
  await page.getByRole('button', { name: '添加', exact: true }).click()
  await page.getByRole('cell', { name: 'East', exact: true }).waitFor()
  assert.equal(writes(calls).length, 0)
})

test('DNS response codes show all choices on open and accept both names and numbers', async t => {
  const { page } = await visit(t, 'core')
  await page.getByRole('tab', { name: 'DNS', exact: true }).click()
  await page.getByRole('button', { name: '添加 DNS 规则' }).click()
  await page.getByRole('menuitem', { name: '普通规则' }).click()
  await page.locator('#dns-rule-action').click()
  await page.getByRole('option', { name: 'predefined' }).click()
  const input = page.locator('#dns-rule-rcode')
  assert.equal(await input.inputValue(), 'NOERROR')
  await page.getByRole('button', { name: '选择响应码' }).click()
  await page.getByRole('option', { name: /NXDOMAIN/ }).click()
  assert.equal(await input.inputValue(), 'NXDOMAIN')
  await input.fill('ref')
  await page.getByRole('option', { name: /REFUSED/ }).waitFor()
  assert.equal(await page.getByRole('option', { name: /NXDOMAIN/ }).count(), 0)
  await input.fill('1234')
  assert.equal(await input.inputValue(), '1234')
  assert.equal(await input.getAttribute('aria-invalid'), 'false')
})

test('the profile file input still opens a local JSON draft without saving', async t => {
  const { page, calls } = await visit(t, 'profiles')
  await page.getByRole('button', { name: '新建配置' }).click()
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('menuitem', { name: '导入 JSON 文件…' }).click(),
  ])
  await chooser.setFiles({ name: 'local.json', mimeType: 'application/json', buffer: Buffer.from('{"outbounds":[]}') })
  await page.getByRole('dialog', { name: '导入配置' }).waitFor()
  assert.ok(!calls.some(c => c.method === 'profile_import'))
})
