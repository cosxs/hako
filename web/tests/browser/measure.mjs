// Run against a Vite production build, with the same synthetic ubus data in
// every iteration. Timings cover response parsing, React, layout and two rAFs.
import { browser, open, sample } from './fixture.mjs'

const chrome = await browser()
const sizes = [100, 500, 1000]
const repeat = Number(process.env.HAKO_SAMPLES || 5)
try {
  for (const route of ['policy', 'rules']) {
    const sets = new Map(sizes.map(size => [size, []]))
    for (const count of [5, ...Array.from({ length: repeat }, () => sizes).flat()]) {
      const app = await open(chrome, { profile: sample(count, route === 'rules' ? 'route_rule' : 'outbound') })
      const { page } = app
      await page.addInitScript(() => {
        window.longest = 0
        new PerformanceObserver(list => {
          if (!window.received) return
          for (const e of list.getEntries()) {
            if (e.startTime >= received - 2) window.longest = Math.max(longest, e.duration)
          }
        }).observe({ type: 'longtask' })
        const fetch = window.fetch
        window.fetch = async (...args) => {
          const response = await fetch(...args)
          if (args[0] !== '/ubus') return response
          const [, , method, data] = JSON.parse(args[1].body).params
          if (method !== 'config_read' || data.scope !== 'profile') return response
          window.received = performance.now()
          const observer = new MutationObserver(() => {
            if (!document.querySelector('[title="item-0"], [title*="item-0.test"]')) return
            observer.disconnect()
            requestAnimationFrame(() => requestAnimationFrame(() => { window.presented = performance.now() - received }))
          })
          observer.observe(document.body, { childList: true, subtree: true })
          return response
        }
      })
      await app.go(route)
      await page.waitForFunction(() => window.presented > 0)
      await page.waitForTimeout(300)
      const stats = await page.evaluate(async () => {
        const result = {
          paint: Math.round(presented), elements: document.querySelectorAll('*').length,
          longest: Math.round(longest),
        }
        const field = document.querySelector('input[type=search]')
        if (field) {
          const start = performance.now()
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'item-')
          field.dispatchEvent(new Event('input', { bubbles: true }))
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          result.search = Math.round(performance.now() - start)
        }
        return result
      })
      sets.get(count)?.push(stats)
      await app.close()
    }
    for (const [count, samples] of sets) {
      const median = Object.fromEntries(Object.keys(samples[0]).map(key =>
        [key, samples.map(s => s[key]).sort((a, b) => a - b)[Math.floor(samples.length / 2)]]))
      console.log(JSON.stringify({ route, count, median, samples }))
    }
  }
} finally {
  await chrome.close()
}
