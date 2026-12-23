// Serve a production build entirely inside Chromium. No router credentials
// or network access, including when a test simulates a write.
import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

export const root = resolve(process.env.HAKO_TEST_DIST || fileURLToPath(new URL('../../dist/', import.meta.url)))
const origin = 'http://127.0.0.1:9724'
const html = await readFile(resolve(root, 'index.html'))

export function browser() {
  const executablePath = process.env.CHROME_BIN
  return chromium.launch(executablePath ? { executablePath } : process.env.CI ? {} : { channel: 'chrome' })
}

export function sample(count = 0, kind = 'route_rule') {
  const items = [
    { kind: 'outbound', id: 'direct', value: { type: 'direct', tag: 'DIRECT' }, extra: { enabled: true, hidden: true } },
    { kind: 'ntp', id: 'ntp', value: { enabled: false, server: 'time.apple.com', interval: '30m' }, extra: { enabled: true } },
  ]
  const groups = { nodes: {}, members: {}, issues: [] }
  for (let i = 0; i < count; i++) {
    const tag = 'item-' + i
    const value = kind === 'outbound' ? { tag, type: 'socks', server: '192.0.2.1', server_port: 1080 }
      : kind === 'group' ? { tag, type: 'selector', outbounds: ['DIRECT'] }
      : { domain_suffix: [tag + '.test'], action: 'route', outbound: 'DIRECT' }
    if (kind === 'group') groups.members[tag] = ['DIRECT']
    items.push({ id: 'id' + i, kind: kind === 'group' ? 'outbound' : kind, extra: { enabled: true }, value })
  }
  return {
    name: 'default', title: '默认配置', mode: 'Rule', revision: 'v1', desired_generation: 2, items, groups,
    inbounds: [], inbound_tags: [], subscription_endpoints: [], tailscale_base: '/etc/hako/tailscale/default/',
    settings: { logs: { auto_clean: '1', retention_days: '7' }, router: { proxy: '1', dns: '1' }, latency: {} },
  }
}

export async function open(instance, options = {}) {
  const page = await instance.newPage({ locale: 'zh-CN', viewport: { width: options.width || 1440, height: 940 } })
  page.setDefaultTimeout(7000)
  const errors = [], calls = []
  const profile = options.profile ?? sample()
  const apply = { running: true, enabled: true, apply_state: 'applied', desired_generation: 2, applied_generation: 2, network: {} }
  const status = { ...apply, profile: 'default', profile_title: '默认配置', uptime: 30, version: 'test',
    core: { installed: true, supported: true, version: '1.15.0-beta.5', min_version: '1.15.0-beta.5', arch: 'x86_64' },
    takeover: {}, clash_api: null }
  const defaults = {
    apply_status: apply, status, latency: {}, external_ip: { address: '192.0.2.4' },
    traffic: { up: [], down: [] },
    overview: { connections: null, dhcp_devices: 1, network: null }, router_options: { users: {}, groups: {}, services: [] },
    upstream_dns: { addresses: [] }, config_defaults: { items: [] }, config_references: { users: [], references: [] },
    outbounds: { available: true, groups: {}, delays: {}, names: [] }, log_read: { content: '', size: 0 },
    dump: { interface: [] }, profile_list: { profile: 'default', profiles: [{name:'default', title:'默认配置', type:'local'}] },
  }
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('hako.session', 'browser-test'))
  await page.route('**/*', async route => {
    const req = route.request()
    const { origin: target, pathname } = new URL(req.url())
    if (target !== origin) return route.abort()
    if (pathname === '/hako/') return route.fulfill({ contentType: 'text/html', body: html })
    if (/^\/hako\/assets\/[\w.-]+\.(?:css|js)$/.test(pathname))
      return route.fulfill({ path: resolve(root, pathname.slice(6)), contentType: pathname.endsWith('css') ? 'text/css' : 'text/javascript' })
    if (pathname !== '/ubus') return route.abort()
    const { id, params: [, object, method, args] } = req.postDataJSON()
    calls.push({ object, method, args, time: Date.now() })
    let result = await options.rpc?.(method, args, profile)
    if (result === undefined && method === 'config_read') {
      const { revision, settings, inbounds, groups } = profile
      result = { profile, settings: { settings, revision }, inbound: { items: inbounds, revision }, groups }[args.scope]
    }
    if (result === undefined) result = defaults[method]
    if (result === undefined) errors.push('unhandled ' + method)
    await route.fulfill({ json: { jsonrpc: '2.0', id, result: [0, result ?? { error: 'unexpected' }] } })
  })
  const go = async name => {
    await page.goto(origin + '/hako/#/' + name)
    await page.waitForURL('**/#/' + name)
    await page.locator('main h1').waitFor()
  }
  return { page, profile, calls, go, errors,
    async close() { await page.close(); assert.deepEqual(errors, []) } }
}

export async function until(predicate, message = 'condition not met', timeout = 6500) {
  const stop = Date.now() + timeout
  do {
    if (await predicate()) return
    await delay(25)
  } while (Date.now() < stop)
  assert.fail(message)
}
