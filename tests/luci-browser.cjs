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
      status: { enabled: true, running: true, core: { installed: true, supported: true }, clash_api: { modes: ['Rule', 'Direct', 'Global'], mode: 'Rule' } },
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
          const data = fixtures[method] ?? await (queue = queue.then(() => call(method, args)))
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
    const go = async path => {
      await page.goto(root + '/' + path)
      await page.locator('#view h2').first().waitFor()
    }
    const click = (name, index = 0) => page.getByRole('button', { name, exact: true }).nth(index).click()
    const modal = page.locator('#modal_overlay')
    const tab = name => modal.getByText(name, { exact: true }).first().click()
    const input = (sid, key) => page.locator('[id="widget.cbid.json.' + sid + '.' + key + '"]')
    const field = (sid, key) => page.locator('[data-field="cbid.json.' + sid + '.' + key + '"]')
    const check = (sid, key) => field(sid, key).locator('input[type=checkbox]').first()
    const save = async (label = '保存') => {
      const count = operations.length + simulated
      const navigation = page.waitForEvent('load', { timeout: 11000 })
      await click(label)
      try { await navigation } catch {
        throw new Error(failures.join('; ') || (await page.locator('.alert-message').allTextContents()).join('; ') || 'Save did not complete')
      }
      await page.locator('#view h2').first().waitFor()
      assert.equal(operations.length + simulated, count + 1)
    }
    const read = async (kind, tag, scope = 'profile') => {
      await queue
      const data = await (queue = queue.then(() => call('config_read', { scope })))
      return data.items.find(s => s.kind === kind && (!tag || s.value.tag === tag))
    }

    await page.setViewportSize({ width: 390, height: 850 })
    for (const path of ['activity', 'takeover', 'policy', 'endpoints', 'rules/list', 'rules/sets', 'rules/settings',
      'core/log', 'core/dns', 'core/ntp', 'core/http', 'core/api', 'core/experimental', 'profiles', 'logs', 'settings']) {
      await go(path)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path)
    }
    await page.setViewportSize({ width: 1280, height: 880 })
    await go('core/log')
    await check('log', 'disabled').check()
    await input('log', 'level').selectOption('info')
    await save()
    assert.equal((await read('log')).value.level, 'info')
    await go('core/ntp')
    await input('ntp', 'interval').fill('45')
    await save()
    assert.equal((await read('ntp')).value.interval, '45m')

    await go('core/dns')
    await click('添加')
    await input('server', 'type').selectOption('https')
    await input('server', 'server').fill('192.0.2.53')
    await input('server', 'tag').fill('local-https')
    await tab('TLS')
    await input('server', 'tls__server_name').fill('dns.example.org')
    await save()
    const dns = (await read('dns_server', 'local-https')).value
    assert.equal(dns.server_port, 443)
    assert.equal(dns.tls.server_name, 'dns.example.org')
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
    const firstRule = page.locator('#view table').nth(2).locator('tbody tr').first()
    await click('下移')
    await firstRule.getByText('全部匹配').waitFor()
    assert.deepEqual(await dnsOrder(), [initialOrder[1], initialOrder[0], ...initialOrder.slice(2)])
    await click('上移')
    await firstRule.getByText(/条子规则/).waitFor()
    assert.deepEqual(await dnsOrder(), initialOrder)
    await click('DNS 设置')
    await click('取消')

    await go('core/http')
    assert.equal(await page.locator('#view .cbi-button-remove').count(), 0)
    await click('添加')
    await input('client', 'tag').fill('http-test')
    await input('client', 'version').selectOption('3')
    await input('client', 'initial_packet_size').fill('1300')
    await save()
    assert.equal((await read('http_client', 'http-test')).value.initial_packet_size, 1300)

    await go('core/api')
    await input('api', 'listen').fill('127.0.0.1')
    await input('api', 'listen_port').fill('19091')
    await page.getByText('面板', {exact: true}).first().click()
    await input('api', 'dashboard__update_interval').fill('24')
    await save()
    assert.equal((await read('service')).value.dashboard.update_interval, '24h')
    await page.locator('#view a').filter({ hasText: /^基础$/ }).first().click()
    await input('api', 'listen').fill('')
    await input('api', 'listen_port').fill('')
    await click('保存')
    await modal.getByText('删除 sing-box API 服务', {exact: true}).waitFor()
    await click('取消')
    assert.equal((await read('service')).value.listen_port, 19091)

    await go('core/experimental')
    await input('clash_api', 'external_controller').fill('127.0.0.1:19090')
    await check('cache_file', 'enabled').uncheck()
    await input('cache_file', 'cache_id').fill('temporary')
    await save()
    assert.equal((await read('clash_api')).value.external_controller, '127.0.0.1:19090')
    assert.equal((await read('cache_file')).value.cache_id, 'temporary')

    calls.length = 0
    await go('takeover')
    assert.equal(calls.filter(m => m === 'luci.hako.config_read').length, 1)
    await click('添加 Mixed')
    await click('添加用户')
    await input('listener_users_0', 'username').fill('alice')
    await input('listener_users_0', 'password').fill('example')
    await save()
    const listener = await read('inbound', 'mixed-in', 'inbound')
    assert.equal(listener.extra.enabled, false)
    assert.equal(listener.value.users[0].username, 'alice')

    await go('endpoints')
    await click('添加 Tailscale')
    await input('tailscale', 'tag').fill('ts-private')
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
    await save()
    assert.equal((await read('outbound', 'proxy1')).value.type, 'socks')
    await click('添加策略组')
    await input('group', 'tag').fill('manual')
    await tab('成员')
    await modal.locator('select[aria-label="添加 outbounds"]').selectOption('proxy1')
    await save()
    assert.deepEqual((await read('outbound', 'manual')).value.outbounds, ['proxy1'])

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

    await go('rules/sets')
    await click('复制')
    const copy = await input('set', 'tag').inputValue()
    assert.equal(copy, 'geoip-cn 副本')
    await save()
    assert.equal((await read('rule_set', copy)).value.tag, copy)
    await click('添加规则集')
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
    await go('rules/settings')
    for (const key of ['final', 'default_http_client']) {
      const choices = await input('route', key).locator('option').evaluateAll(list => list.map(o => o.value))
      assert.ok(choices.length && !choices.includes(''))
      assert.equal(choices.length, new Set(choices).size)
    }
    await input('route', 'default_domain_resolver__timeout').fill('4s')
    await save()
    assert.equal((await read('route')).value.default_domain_resolver.timeout, '4s')

    await go('rules/list')
    // Sort twice from the same document. Both saves must use the latest revision.
    const first = page.locator('#view table').first().locator('tbody tr').first()
    const before = await page.evaluate(() => performance.timeOrigin)
    for (const expected of ['geoip-cn', 'geosite-cn']) {
      await first.locator('select').selectOption({ label: '下移' })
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
    await go('core/ntp')
    assert.ok(await input('ntp', 'server').isDisabled())
    assert.ok(await page.getByRole('button', { name: '保存', exact: true }).isDisabled())
    await go('core/dns')
    assert.ok(await page.getByRole('button', { name: '编辑', exact: true }).first().isDisabled())
    await go('core/log')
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
    console.log('LuCI private bus: 16 views, ' + operations.length + ' saved transactions and config_preview passed')
  } finally {
    if (browser) await browser.close()
    child.stdin.end()
    await closed
  }
}

run().catch(error => { console.error(error.message); process.exitCode = 1 })
