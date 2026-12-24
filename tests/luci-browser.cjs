// Optional integration check for a dedicated OpenWrt test guest reached over
// a loopback SSH tunnel. Requires playwright-core and Chrome on the workstation.
// Set HAKO_TEST_SSH_CONFIG, HAKO_TEST_PASSWORD_FILE, HAKO_TEST_URL and
// HAKO_TEST_HOST (an SSH alias). No test data is written to the system manager.
'use strict'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { chromium } = require('playwright-core')

const origin = new URL(process.env.HAKO_TEST_URL)
assert.equal(origin.hostname, '127.0.0.1')
const root = origin.origin + '/cgi-bin/luci/admin/services/hako'
const host = process.env.HAKO_TEST_HOST
assert.match(host || '', /^[a-zA-Z0-9_][\w.-]*$/)

// Use the installed worker, unmodified, in the same private-bus mode as
// tests/router-manager.sh. Passing both paths disables live network actions.
const start = String.raw`
set -eu
umask 077
dir=$(mktemp -d /tmp/hako-ui.XXXXXXXX)
bus=
manager=
cleanup() {
  for pid in "$manager" "$bus"; do
    [ -z "$pid" ] || { kill "$pid" 2>/dev/null || :; wait "$pid" 2>/dev/null || :; }
  done
  rm -r "$dir"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
mkdir "$dir/acl" "$dir/run"
socket="$dir/bus.sock"
/sbin/ubusd -s "$socket" -A "$dir/acl" </dev/null >&2 &
bus=$!
# wait_for waits for an object on a connected bus, not for ubusd to start.
for i in $(seq 1 40); do
  ubus -s "$socket" list >/dev/null 2>&1 && break
  kill -0 "$bus"
  ucode -e 'sleep(50)'
done
ucode /usr/share/hako/manager.uc "$socket" "$dir/run" </dev/null >&2 &
manager=$!
ubus -t 15 -s "$socket" wait_for luci.hako
echo ready
while read -r method args; do
  case "$method" in
    verify)
      ubus -t 15 -s "$socket" -S call luci.hako config_preview '{"profile":"default"}' | jsonfilter -e '@.content' > "$dir/config.json"
      if /usr/libexec/hako/sing-box check -c "$dir/config.json" -D "$dir" >&2; then echo '{"valid":true}'; else echo '{"valid":false}'; fi ;;
    config_read|config_save|config_defaults|config_preview|config_references|profile_create|profile_delete|profile_export|profile_list|group_state)
      ubus -t 15 -s "$socket" -S call luci.hako "$method" "$args" ;;
    *) exit 2 ;;
  esac
done
`

async function run() {
  const password = fs.readFileSync(process.env.HAKO_TEST_PASSWORD_FILE, 'utf8').trim()
  const child = spawn('ssh', ['-T', '-F', process.env.HAKO_TEST_SSH_CONFIG, host, start],
    { stdio: ['pipe', 'pipe', 'inherit'] })
  const closed = new Promise((resolve, reject) => {
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('Private manager stopped: ' + code)))
    child.on('error', reject)
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let browser
  try {
    assert.equal((await lines.next()).value, 'ready')
    const operations = []
    let simulated = 0
    const calls = []
    const failures = []
    async function call(method, args = {}) {
      child.stdin.write(method + ' ' + JSON.stringify(args) + '\n')
      const { value, done } = await lines.next()
      assert.ok(!done, 'Private bus closed')
      return JSON.parse(value)
    }
    browser = await chromium.launch({ channel: 'chrome', args: ['--no-proxy-server'] })
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    page.setDefaultTimeout(9000)
    page.on('pageerror', error => failures.push(error.message))
    const login = await page.request.post(root, { form: { luci_username: 'root', luci_password: password }, maxRedirects: 0 })
    assert.ok([200, 302, 303].includes(login.status()), 'LuCI login failed')
    const fixtures = {
      status: {
        enabled: true, running: true, apply_state: 'applied', desired_generation: 7,
        config: { revision: 'active' }, profile_title: '默认配置', uptime: 123, version: '0.1.0-r18',
        core: { installed: true, supported: true, version: '1.15.0-beta.5' },
        clash_api: { modes: ['Rule', 'Direct', 'Global'], mode: 'Rule' }
      },
      traffic: { up: [5120, 3072], down: [8192, 4096] },
      upstream_dns: { addresses: ['192.0.2.1'] }, outbounds: { available: false },
      router_options: { users: {}, groups: {}, services: [] }, log_read: { content: '', size: 0 },
    }
    // LuCI may batch its own reads with Hako calls. Only forward the former
    // to the guest HTTP server, and serialize all private bus transactions.
    let queue = Promise.resolve()
    await page.route('**/*', async route => {
      const request = route.request()
      if (request.method() !== 'POST') return route.continue()
      try {
        const payload = request.postDataJSON()
        const replies = []
        for (const message of [].concat(payload)) {
          const [, object, method, args] = message.params || []
          calls.push(object + '.' + method)
          if (object !== 'luci.hako') {
            assert.ok(!JSON.stringify(message).includes('luci.hako'))
            const response = await route.fetch({ postData: JSON.stringify(message) })
            replies.push(await response.json())
            continue
          }
          const fixture = fixtures[method]
          const data = typeof fixture === 'function' ? fixture(args) : fixture ?? await (queue = queue.then(() => call(method, args)))
          if (typeof data.error === 'string') failures.push(method + ': ' + (data.message || data.error))
          if (data.saved && fixtures[method]) simulated++
          else if (data.saved) operations.push(method)
          replies.push({ jsonrpc: '2.0', id: message.id, result: [0, data] })
        }
        await route.fulfill({ json: Array.isArray(payload) ? replies : replies[0] })
      } catch (error) {
        failures.push(error.message)
        await route.abort()
      }
    })
    const activePane = page.locator('#view > div > div > [data-tab-active="true"]')
    const switchTab = async key => {
      await page.locator('#view .cbi-tabmenu').first().locator('li[data-tab="' + key + '"] a').click()
      assert.equal(await activePane.getAttribute('data-tab'), key)
    }
    const go = async (path, key) => {
      if (!key || page.url() !== root + '/' + path) {
        await page.goto(root + '/' + path)
        await page.locator('#view h3:visible').first().waitFor()
      }
      if (key) await switchTab(key)
    }
    const click = (name, index = 0) => page.getByRole('button', { name, exact: true }).nth(index).click()
    const modal = page.locator('#modal_overlay')
    const tab = name => modal.getByText(name, { exact: true }).first().click()
    const input = (sid, key) => page.locator('[id="widget.cbid.json.' + sid + '.' + key + '"]')
    const field = (sid, key) => page.locator('[data-field="cbid.json.' + sid + '.' + key + '"]')
    const check = (sid, key) => field(sid, key).locator('input[type=checkbox]').first()
    const save = async (label = '保存') => {
      const count = operations.length + simulated
      const previous = await activePane.count() ? await activePane.locator('.cbi-map').first().elementHandle() : null
      const ready = previous ? page.waitForFunction(node => !node.isConnected, previous) : page.waitForEvent('load', { timeout: 11000 })
      await click(label)
      try { await ready } catch {
        throw new Error(failures.join('; ') || (await page.locator('.alert-message').allTextContents()).join('; ') || 'Save did not complete')
      }
      await page.locator('#view h3:visible').first().waitFor()
      assert.equal(operations.length + simulated, count + 1)
    }
    // LuCI positions the row optimistically. Wait for the confirmed render,
    // not just for a text change in the table.
    const drag = async (rows, from, to) => {
      const handle = rows.nth(from).locator('.drag-handle')
      const previous = await handle.elementHandle()
      const target = rows.nth(to)
      const height = (await target.boundingBox()).height
      await handle.dragTo(target, { targetPosition: { x: 25, y: Math.floor(height * (from < to ? .8 : .2)) } })
      await page.waitForFunction(node => !node.isConnected, previous)
    }
    const read = async (kind, tag, scope = 'profile') => {
      await queue
      const data = await (queue = queue.then(() => call('config_read', { scope })))
      return data.items.find(s => s.kind === kind && (!tag || s.value.tag === tag))
    }

    await page.setViewportSize({ width: 390, height: 850 })
    const sections = {
      core: ['log', 'dns', 'ntp', 'http', 'api', 'experimental'],
      rules: ['list', 'sets', 'settings']
    }
    for (const path of ['activity', 'takeover', 'policy', 'endpoints', 'rules', 'core', 'profiles', 'logs', 'settings']) {
      calls.length = 0
      await go(path)
      assert.equal(await page.locator('#view h2').count(), 0, path)
      const start = await page.evaluate(() => performance.timeOrigin)
      for (const key of sections[path] || [null]) {
        if (key) await switchTab(key)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + '/' + key)
      }
      if (sections[path]) {
        assert.equal(await page.evaluate(() => performance.timeOrigin), start)
        assert.equal(calls.filter(m => m === 'luci.hako.config_read').length, 1)
        assert.equal(await page.locator('#tabmenu .tabs').count(), 1)
      }
    }
    await page.setViewportSize({ width: 1280, height: 880 })
    // The live manager must never receive the browser's control or mode writes.
    const commands = []
    fixtures.service_control = ({ action, desired_generation }) => {
      commands.push([action, desired_generation])
      fixtures.status.running = fixtures.status.enabled = action !== 'stop'
      fixtures.status.apply_state = action === 'reload' ? 'failed' : action === 'stop' ? 'stopped' : 'applied'
      return { saved: true }
    }
    fixtures.apply_retry = ({ desired_generation }) => {
      commands.push(['retry', desired_generation])
      fixtures.status.apply_state = 'applied'
      return { apply_state: 'pending' }
    }
    fixtures.mode_set = ({ mode, revision }) => {
      commands.push([mode, revision])
      fixtures.status.clash_api.mode = mode
      return { saved: true }
    }
    calls.length = 0
    await go('activity')
    const activity = page.locator('#view')
    const trafficTable = activity.locator('table').last()
    await trafficTable.getByText('8.00 KiB/s', { exact: true }).waitFor()
    assert.match(await trafficTable.innerText(), /下载\s+4\.00 KiB\/s\s+平均\s+6\.00 KiB\/s\s+峰值\s+8\.00 KiB\/s/)
    assert.match(await trafficTable.innerText(), /上传\s+3\.00 KiB\/s\s+平均\s+4\.00 KiB\/s\s+峰值\s+5\.00 KiB\/s/)
    for (const line of ['rx', 'tx'])
      assert.match(await activity.locator('svg #' + line).getAttribute('points'), /^\d+[.\d]*,\d+/)
    const mode = page.getByLabel('出站模式')
    assert.equal((await mode.boundingBox()).width, 210)
    await mode.selectOption('Global')
    await page.waitForFunction(() => !document.querySelector('[aria-label="出站模式"]').disabled)
    await click('重载')
    await click('重试')
    await activity.getByText('重试', { exact: true }).waitFor({ state: 'hidden' })
    await click('停止')
    await activity.getByText('已停止', { exact: true }).waitFor()
    assert.ok(await mode.isDisabled())
    assert.equal(await activity.locator('svg #rx').getAttribute('points'), '')
    assert.equal(await trafficTable.getByText('—', { exact: true }).count(), 6)
    const stopped = calls.length
    await page.waitForTimeout(1200)
    assert.ok(!calls.slice(stopped).includes('luci.hako.traffic'))
    fixtures.traffic = { up: [0], down: [0] }
    await click('启用并启动')
    await activity.getByText('运行中', { exact: true }).waitFor()
    await trafficTable.getByText('0 B/s', { exact: true }).first().waitFor()
    assert.deepEqual(commands, [['Global', 'active'], ['reload', 7], ['retry', 7], ['stop', 7], ['start', 7]])
    assert.ok(!calls.includes('luci.hako.overview'))
    fixtures.status.clash_api.mode = 'Rule'
    await go('core', 'ntp')
    await input('ntp', 'interval').fill('45')
    await switchTab('log')
    await check('log', 'disabled').check()
    await input('log', 'level').selectOption('info')
    await save()
    assert.equal((await read('log')).value.level, 'info')
    assert.equal((await read('ntp')).value.interval, '30m')
    await switchTab('ntp')
    assert.equal(await input('ntp', 'interval').inputValue(), '45')
    await save()
    assert.equal((await read('ntp')).value.interval, '45m')

    await go('core', 'dns')
    await click('添加')
    await input('server', 'type').selectOption('https')
    await input('server', 'server').fill('192.0.2.53')
    await input('server', 'tag').fill('local-https')
    await tab('TLS')
    await input('server', 'tls__server_name').fill('dns.example.org')
    await check('server', 'tls__utls__enabled').check()
    await save()
    const dns = (await read('dns_server', 'local-https')).value
    assert.equal(dns.server_port, 443)
    assert.equal(dns.tls.server_name, 'dns.example.org')
    assert.equal(dns.tls.utls.fingerprint, 'chrome')
    await click('DNS 设置')
    await input('dns', 'optimistic_timeout').fill('36')
    await save()
    assert.equal((await read('dns')).value.optimistic.timeout, '36h')
    await click('添加逻辑规则')
    await tab('匹配条件')
    await click('添加逻辑子规则')
    await click('添加普通子规则')
    await modal.locator('.cbi-dropdown:visible').first().click()
    await modal.locator('[data-value=query_dnssec]:visible').first().click()
    await modal.locator('h4').first().click()
    await tab('动作')
    await input('rule_0', 'server').selectOption('local-https')
    await save()
    assert.equal((await read('dns_rule')).value.rules[0].rules[0].query_dnssec, true)

    await click('添加普通规则')
    await tab('动作')
    await input('rule_0', 'server').selectOption('local-https')
    await save()
    const dnsOrder = async () => (await call('config_read', { scope: 'profile' })).items
      .filter(s => s.kind === 'dns_rule').map(s => s.id)
    const initialOrder = await dnsOrder()
    const dnsRows = activePane.locator('table').nth(2).locator('tbody tr')
    const firstRule = dnsRows.first()
    assert.equal(await activePane.locator('table').nth(3).locator('.drag-handle').count(), 0)
    await drag(dnsRows, 0, 1)
    await firstRule.getByText('全部匹配').waitFor()
    assert.deepEqual(await dnsOrder(), [initialOrder[1], initialOrder[0], ...initialOrder.slice(2)])
    await drag(dnsRows, 1, 0)
    await firstRule.getByText(/条子规则/).waitFor()
    assert.deepEqual(await dnsOrder(), initialOrder)
    await click('DNS 设置')
    await click('取消')

    await go('core', 'http')
    assert.equal(await activePane.locator('.cbi-button-remove').count(), 0)
    await click('添加')
    await input('client', 'tag').fill('http-test')
    await input('client', 'version').selectOption('3')
    await input('client', 'initial_packet_size').fill('1300')
    await save()
    assert.equal((await read('http_client', 'http-test')).value.initial_packet_size, 1300)

    await go('core', 'api')
    await input('api', 'listen').fill('127.0.0.1')
    await input('api', 'listen_port').fill('19091')
    await page.getByText('面板', {exact: true}).first().click()
    await input('api', 'dashboard__update_interval').fill('24')
    await save()
    assert.equal((await read('service')).value.dashboard.update_interval, '24h')
    await activePane.locator('a').filter({ hasText: /^基础$/ }).first().click()
    await input('api', 'listen').fill('')
    await input('api', 'listen_port').fill('')
    await click('保存')
    await modal.getByText('删除 sing-box API 服务', {exact: true}).waitFor()
    await click('取消')
    assert.equal((await read('service')).value.listen_port, 19091)

    await go('core', 'experimental')
    await input('clash_api', 'external_controller').fill('127.0.0.1:19090')
    await check('cache_file', 'enabled').uncheck()
    await input('cache_file', 'cache_id').fill('temporary')
    await save()
    assert.equal((await read('clash_api')).value.external_controller, '127.0.0.1:19090')
    assert.equal((await read('cache_file')).value.cache_id, 'temporary')

    calls.length = 0
    await go('takeover')
    assert.equal(calls.filter(m => m === 'luci.hako.config_read').length, 1)
    await click('添加')
    assert.equal(await input('listener', 'type').inputValue(), 'mixed')
    await click('添加用户')
    await input('listener_users_0', 'username').fill('alice')
    await input('listener_users_0', 'password').fill('example')
    await save()
    const listener = await read('inbound', 'mixed-in', 'inbound')
    assert.equal(listener.extra.enabled, false)
    assert.equal(listener.value.users[0].username, 'alice')

    await click('添加')
    await input('listener', 'type').selectOption('tproxy')
    await modal.getByText('UDP NAT', { exact: true }).waitFor()
    assert.equal(await input('listener', 'tag').inputValue(), 'tproxy-in')
    await save()
    const tp = await read('inbound', 'tproxy-in', 'inbound')
    assert.equal(tp.value.type, 'tproxy')
    assert.equal(tp.extra.enabled, false)
    await drag(page.locator('#cbi-json-custom tbody tr'), 1, 0)
    const deviceRows = (await call('config_read', { scope: 'inbound' })).items
    assert.deepEqual(deviceRows.map(s => s.value.tag), ['tun-in', 'tproxy-in', 'mixed-in'])

    await go('endpoints')
    await click('添加')
    assert.equal(await input('wireguard', 'type').inputValue(), 'wireguard')
    await input('wireguard', 'tag').fill('ts-private')
    await input('wireguard', 'type').selectOption('tailscale')
    assert.equal(await input('tailscale', 'tag').inputValue(), 'ts-private')
    await tab('网络')
    await input('tailscale', 'relay_server_port').fill('0')
    await tab('服务')
    await check('tailscale', 'ssh_server__disable_sftp').check()
    await save()
    const ts = await read('endpoint', 'ts-private')
    assert.equal(ts.value.ssh_server.disable_sftp, true)
    assert.equal(ts.value.relay_server_port, 0)

    await go('policy')
    await click('添加节点')
    await input('node', 'type').selectOption('socks')
    await input('node', 'version').waitFor()
    await input('node', 'tag').fill('proxy1')
    await input('node', 'server').fill('192.0.2.88')
    await input('node', 'server_port').fill('1080')
    await check('node', 'udp_over_tcp__enabled').check()
    await save()
    const proxy = (await read('outbound', 'proxy1')).value
    assert.equal(proxy.type, 'socks')
    assert.deepEqual(proxy.udp_over_tcp, { enabled: true, version: 2 })
    await click('添加策略组')
    await input('group', 'tag').fill('manual')
    await tab('成员')
    const member = modal.getByLabel('添加 outbounds', { exact: true })
    await member.selectOption('DIRECT')
    await member.selectOption('proxy1')
    await drag(modal.locator('#cbi-group-outbounds tbody tr'), 1, 0)
    await save()
    assert.deepEqual((await read('outbound', 'manual')).value.outbounds, ['proxy1', 'DIRECT'])
    assert.equal(await page.getByRole('button', { name: '全部更新' }).count(), 0)

    // A rename must not materialize UI defaults or coerce a valid zero.
    const source = await call('config_read', { scope: 'profile' })
    const group = { tag: 'original', type: 'urltest', outbounds: ['DIRECT'], tolerance: 0 }
    const seeded = await call('config_save', {
      scope: 'profile', revision: source.revision, profile: source.name,
      ops: [{ action: 'add', kind: 'outbound', id: 'test_url', value: group }]
    })
    assert.ok(seeded.saved)
    await go('policy')
    await page.locator('tr').filter({ hasText: 'original' }).getByRole('button', { name: '编辑' }).click()
    await input('group', 'tag').fill('renamed')
    await save()
    assert.deepEqual((await read('outbound', 'renamed')).value, { ...group, tag: 'renamed' })

    await go('rules', 'settings')
    await input('route', 'default_domain_resolver__timeout').fill('invalid')
    await switchTab('sets')
    assert.equal(await activePane.getByRole('button', { name: '复制' }).count(), 0)
    await click('添加规则集')
    const httpClient = input('set', 'http_client')
    assert.equal(await httpClient.inputValue(), '')
    assert.equal(await httpClient.locator('option:checked').textContent(), '继承（HTTP Client）')
    assert.equal(await httpClient.locator('option[value="HTTP Client"]').textContent(), 'HTTP Client')
    await input('set', 'type').selectOption('inline')
    await input('set', 'tag').fill('inline-example')
    await click('添加普通规则')
    await modal.locator('.cbi-dropdown:visible').first().click()
    await modal.locator('[data-value=query_type]:visible').first().click()
    await modal.locator('h4').first().click()
    const query = field('rule_0', 'query_type').locator('input[type=text]').last()
    await query.fill('AAAA')
    await query.press('Enter')
    await save()
    assert.deepEqual((await read('rule_set', 'inline-example')).value.rules[0].query_type, ['AAAA'])
    await go('rules', 'settings')
    assert.equal(await input('route', 'default_domain_resolver__timeout').inputValue(), 'invalid')
    await click('重置')
    await page.waitForFunction(() => document.getElementById('widget.cbid.json.route.default_domain_resolver__timeout')?.value === '')
    for (const key of ['final', 'default_http_client']) {
      const choices = await input('route', key).locator('option').evaluateAll(list => list.map(o => o.value))
      assert.ok(choices.length && !choices.includes(''))
      assert.equal(choices.length, new Set(choices).size)
    }
    const alignment = await activePane.locator('[data-tab="basic"] .cbi-value:not(.hidden)').evaluateAll(rows =>
      rows.map(row => [row.querySelector('label').getBoundingClientRect().right,
        row.querySelector('.cbi-value-field').getBoundingClientRect().left]))
    assert.ok(alignment.length > 3 && alignment.every(([r, l]) => r === alignment[0][0] && l === alignment[0][1]))
    await input('route', 'default_domain_resolver__timeout').fill('4s')
    await save()
    assert.equal((await read('route')).value.default_domain_resolver.timeout, '4s')

    await go('rules', 'list')
    assert.equal((await call('config_defaults', { kind: 'route_rule' })).error, 'invalid_scope')
    assert.ok((await call('config_defaults', { kind: 'dns_rule' })).items.length > 0)
    // Sort twice from the same document. Both saves must use the latest revision.
    assert.equal(await activePane.getByRole('button', { name: '恢复默认规则' }).count(), 0)
    assert.equal(await activePane.locator('table').last().locator('.drag-handle').count(), 0)
    const customRows = activePane.locator('table').first().locator('tbody tr')
    const first = customRows.first()
    const before = await page.evaluate(() => performance.timeOrigin)
    for (const expected of ['geoip-cn', 'geosite-cn']) {
      await drag(customRows, 0, 1)
      await first.getByText(expected, { exact: false }).waitFor()
      const rows = (await call('config_read', { scope: 'profile' })).items
      assert.deepEqual(rows.find(r => r.kind === 'route_rule' && !r.extra.builtin).value.rule_set, [expected])
    }
    assert.equal(await page.evaluate(() => performance.timeOrigin), before)
    calls.length = 0
    await click('添加逻辑规则')
    await tab('匹配条件')
    for (let i = 0; i < 3; i++) await click('添加普通子规则')
    for (const method of ['luci-rpc.getNetworkDevices', 'luci-rpc.getHostHints', 'network.interface.dump'])
      assert.equal(calls.filter(m => m === method).length, 1, method)
    assert.ok(!calls.includes('luci.hako.config_read'))
    await click('取消')
    await click('添加普通规则')
    await tab('匹配条件')
    await modal.locator('.cbi-dropdown:visible').first().click()
    await modal.locator('[data-value=domain_suffix]:visible').first().click()
    await modal.locator('h4').first().click()
    const suffix = field('rule_0', 'domain_suffix').locator('input[type=text]').last()
    await suffix.fill('example.org')
    await suffix.press('Enter')
    await tab('动作')
    await input('rule_0', 'outbound').selectOption('manual')
    await save()
    const preview = await call('config_preview', { profile: 'default' })
    const config = JSON.parse(preview.content)
    assert.ok(config.route.rules.some(r => r.outbound === 'manual' && r.domain_suffix.includes('example.org')))
    assert.ok(!config.inbounds.some(v => v.tag === 'mixed-in'))
    assert.ok((await call('verify')).valid, 'sing-box rejected the generated configuration')
    // A remote document is read-only. Shared device fields remain writable.
    fixtures.config_read = { ...await call('config_read', { scope: 'profile' }), readonly: true }
    await go('core', 'ntp')
    assert.ok(await input('ntp', 'server').isDisabled())
    assert.ok(await page.getByRole('button', { name: '保存', exact: true }).isDisabled())
    await go('core', 'dns')
    assert.ok(await page.getByRole('button', { name: '编辑', exact: true }).first().isDisabled())
    assert.equal(await activePane.locator('.drag-handle').count(), 0)
    await go('core', 'log')
    assert.ok(await input('log', 'level').isEnabled())
    delete fixtures.config_read

    // Simulate failure after an acknowledged save without touching the live core.
    fixtures.apply_status = { desired_generation: 44, apply_state: 'failed', error: { code: 'check_failed' } }
    fixtures.config_save = { enabled: true, saved: true, revision: 'test', desired_generation: 44, applied_generation: 43 }
    await input('log', 'level').selectOption('debug')
    await save()
    await page.getByText(/配置已保存，但应用失败/).first().waitFor()
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hako.pending')), null)
    delete fixtures.config_save
    delete fixtures.apply_status
    await go('profiles')
    await click('从默认模板新建')
    await input('profile', 'title').fill('temporary-profile')
    await save()
    assert.ok((await call('profile_list')).profiles.some(p => p.title === 'temporary-profile'))
    await go('logs')
    await check('logs', 'auto_clean').uncheck()
    await input('logs', 'retention_days').fill('8')
    await save()
    await go('settings')
    assert.equal(await page.getByLabel('出站模式').count(), 0)
    assert.equal(await page.getByRole('button', { name: /^(重载|停止|启用并启动|启动)$/ }).count(), 0)
    await input('latency', 'timeout').fill('9')
    await save()
    const { settings } = await call('config_read', { scope: 'settings' })
    assert.equal(settings.logs.retention_days, '8')
    assert.equal(settings.latency.timeout, '9s')
    // Check every node form without bringing up a listener or opening a proxy connection.
    await go('policy')
    for (const type of ['shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls',
      'naive', 'snell', 'ssh', 'socks', 'http']) {
      await click('添加节点')
      await tab('基础')
      const tag = 'sample-' + type
      await input('node', 'tag').fill(tag)
      await input('node', 'server').fill('192.0.2.10')
      await input('node', 'server_port').fill('8443')
      if (type !== 'shadowsocks') {
        const previous = await input('node', 'type').elementHandle()
        await input('node', 'type').selectOption(type)
        await previous.waitForElementState('hidden')
      } else await input('node', 'method').selectOption('aes-128-gcm')
      if (['vmess', 'vless', 'tuic'].includes(type)) await input('node', 'uuid').fill('12345678-1234-4567-8912-abcdef123456')
      if (type === 'snell') await input('node', 'psk').fill('test-only-password')
      if (await input('node', 'password').isVisible()) await input('node', 'password').fill('test-pass')
      if (type === 'socks') await input('node', 'version').selectOption('4a')
      if (type === 'http') await input('node', 'version').selectOption('3')
      if (type === 'vmess') {
        await tab('V2Ray 传输层')
        await input('node', 'transport__type').selectOption('ws')
        await input('node', 'transport__path').fill('/test')
      }
      await save()
      const {value} = await read('outbound', tag)
      assert.equal(value.type, type)
      assert.equal(value.server_port, 8443)
      if (type === 'socks') assert.equal(value.version, '4a')
      if (type === 'vmess') assert.equal(value.transport.path, '/test')
    }
    assert.ok((await call('verify')).valid, 'sing-box rejected a node form')
    assert.deepEqual(failures, [])

    // Exercise existing native values with intentionally omitted defaults.
    const snapshot = await call('config_read', { scope: 'profile' })
    const socks = { type: 'socks', tag: '2', server: '192.0.2.21', server_port: 1080,
      bind_interface: 'lo', domain_resolver: { server: '系统 DNS', timeout: '4s' }, udp_over_tcp: { enabled: true } }
    const tls = { enabled: true, utls: { enabled: true } }
    const result = await call('config_save', { scope: 'profile', profile: snapshot.name, revision: snapshot.revision, ops: [
      { kind: 'outbound', id: 'numeric', action: 'add', value: socks },
      { kind: 'http_client', id: 'numeric_client', action: 'add', value: { tag: '1', version: 2, tls } },
      { kind: 'dns_server', id: 'utls_dns', action: 'add', value: { type: 'tls', tag: 'utls-dns', server: '192.0.2.53', tls } },
      { kind: 'route', id: 'route', action: 'set', unset: ['final', 'default_http_client'] }
    ] })
    assert.ok(result.saved, result.message)
    await go('rules', 'settings')
    assert.equal(await input('route', 'final').inputValue(), 'DIRECT')
    assert.equal(await input('route', 'default_http_client').inputValue(), 'HTTP Client')

    const editRow = name => page.locator('tr').filter({ has: page.getByText(name, { exact: true }) })
      .getByRole('button', { name: '编辑', exact: true }).first().click()
    for (const [path, key, name] of [['core', 'dns', 'utls-dns'], ['core', 'http', '1'], ['policy', null, '2']]) {
      await go(path, key)
      await editRow(name)
      const start = calls.length
      await click('保存')
      await modal.waitFor({ state: 'hidden' })
      assert.ok(!calls.slice(start).includes('luci.hako.config_save'), path)
    }
    assert.equal((await call('config_read', { scope: 'profile' })).revision, result.revision)

    const batch = ['测试全部节点', '测试全部策略组'].map(name => page.getByRole('button', { name, exact: true }))
    for (const button of batch) assert.ok(await button.isDisabled())
    fixtures.outbounds = { available: true, groups: {}, names: ['2'], delays: { '2': 104 } }
    await page.getByText('104 ms', { exact: true }).first().waitFor()
    for (const button of batch) assert.ok(await button.isEnabled())
    fixtures.outbounds = { available: false }
    await page.getByText('104 ms', { exact: true }).first().waitFor({ state: 'hidden' })
    for (const button of batch) assert.ok(await button.isDisabled())

    await editRow('2')
    await tab('拨号字段')
    await input('node', 'bind_interface').fill('')
    await input('node', 'domain_resolver').selectOption('')
    await tab('基础')
    for (const type of ['http', 'socks']) {
      const previous = await input('node', 'type').elementHandle()
      await input('node', 'type').selectOption(type)
      await previous.waitForElementState('hidden')
    }
    await tab('拨号字段')
    assert.equal(await input('node', 'bind_interface').inputValue(), '')
    assert.equal(await input('node', 'domain_resolver').inputValue(), '')
    await save()
    const edited = (await read('outbound', '2')).value
    assert.ok(!('bind_interface' in edited) && !('domain_resolver' in edited))
    assert.deepEqual(edited.udp_over_tcp, { enabled: true })

    for (const [path, key] of [['rules', 'list'], ['core', 'dns']]) {
      await go(path, key)
      await click('添加普通规则')
      await tab('匹配条件')
      await modal.locator('.cbi-dropdown:visible').first().click()
      await modal.locator('[data-value=inbound]:visible').first().click()
      await modal.locator('h4').first().click()
      const inbound = field('rule_0', 'inbound')
      await inbound.locator('.cbi-dropdown').first().click()
      await inbound.locator('[data-value="tun-in"]').first().waitFor({ state: 'attached' })
      assert.equal(await inbound.locator('[data-value="mixed-in"]').count(), 0)
      await click('取消')
    }

    // A different client enables a listener after the UI has checked the old snapshot.
    const device = await call('config_read', { scope: 'inbound' })
    const other = await call('config_save', { scope: 'inbound', revision: device.revision, ops: [
      { kind: 'inbound', id: 'mixed_other', action: 'add', value: { ...listener.value, tag: 'other' }, extra: { enabled: false } }
    ] })
    assert.ok(other.saved)
    await go('takeover')
    const competing = await call('config_save', { scope: 'inbound', revision: other.revision, ops: [
      { kind: 'inbound', id: 'mixed_other', action: 'set', extra: { enabled: true } }
    ] })
    assert.ok(competing.saved)
    const startCalls = calls.length
    await page.locator('tr').filter({ hasText: 'mixed-in' }).getByRole('button', { name: '启用' }).click()
    await page.getByText(/配置已更新，请刷新/).first().waitFor()
    assert.equal(calls.slice(startCalls).filter(m => m === 'luci.hako.config_save').length, 1)
    assert.deepEqual(failures, ['config_save: revision_conflict'])
    assert.equal((await read('inbound', 'mixed-in', 'inbound')).extra.enabled, false)
    assert.ok((await call('verify')).valid, 'sing-box rejected the regression fixtures')
    console.log('LuCI private bus: 9 views, 9 internal tabs, ' + operations.length + ' saved transactions and config_preview passed')
  } finally {
    if (browser) await browser.close()
    child.stdin.end()
    await closed
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
