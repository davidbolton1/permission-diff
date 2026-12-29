// Optional developer smoke test. Install Playwright separately to run it.
// The Action, CLI and standalone review keep zero runtime dependencies.
const { chromium } = require('playwright')
const { resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const assert = require('node:assert/strict')

async function verify() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    timeout: 120000,
  })
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(60000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (r.url().startsWith('http')) errors.push('Unexpected network request')
    })
    const file = resolve(__dirname, '../docs/index.html')
    await page.goto(pathToFileURL(file).href)
    const hit = (op) =>
      page.evaluate((key) => document.querySelector('[data-op="' + key + '"]').click(), op)
    const editor = () => page.locator('.compareButton').click()
    await page.evaluate(() => {
      for (let i = 0; i < 10; i++) {
        document.querySelector('.compareButton').click()
        document.querySelector('#close').click()
      }
      document.querySelector('.compareButton').click()
    })
    // Drain queued close events before asserting the new editor still exists.
    await page.evaluate(
      () =>
        new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))
    )
    assert.equal(await page.locator('#leftDoc').count(), 1)
    await page.locator('#close').click()
    const count = await page.locator('#cases option').count()
    assert.ok(count >= 6)
    for (let i = 0; i < count; i++) {
      await hit('case:' + i)
      const expected = await page.evaluate(() => JSON.stringify(report))
      await editor()
      await hit('loadSample')
      await hit('compareNow')
      assert.equal(await page.locator('#editor').count(), 0)
      assert.equal(await page.evaluate(() => JSON.stringify(report)), expected)
      await hit('clearLocal')
    }
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const overflow = await page.evaluate((count) => {
        const issues = []
        const click = (key) => document.querySelector('[data-op="' + key + '"]').click()
        function check(i) {
          for (const el of document.querySelectorAll(
            'body,main,.flow,.box,.bar,.node,.matrix,.om,.record'
          )) {
            if (el.clientWidth && el.scrollWidth > el.clientWidth + 2) issues.push([i, el.className])
          }
        }
        for (let i = 0; i < count; i++) {
          click('case:' + i)
          check(i)
          if (document.querySelector('[data-op="fix"]')) {
            click('fix')
            check(i)
            click('orig')
          }
        }
        return issues
      }, count)
      assert.deepEqual(overflow, [], 'Overflow at ' + width + 'px: ' + JSON.stringify(overflow))
    }
    assert.deepEqual(errors, [])
    const site = await browser.newPage({ viewport: { width: 390, height: 844 } })
    site.on('pageerror', (e) => errors.push(e.message))
    const origin = 'https://example.test/permission-diff/'
    await site.route('**/*', (route) => {
      if (route.request().url() === origin)
        return route.fulfill({ path: file, contentType: 'text/html' })
      errors.push('Unexpected request from demo')
      return route.abort()
    })
    await site.goto(origin + '#payouts')
    assert.match(await site.title(), /Payout control/)
    assert.equal(await site.locator('a[download="Permission-Diff.html"]').count(), 1)
    await site.locator('#cases').selectOption('1')
    assert.equal(site.url(), origin + '#threshold')
    await site.locator('.compareButton').click()
    await site.locator('[data-op="loadSample"]').click()
    await site.locator('[data-op="compareNow"]').click()
    await site.locator('[data-op="clearLocal"]').waitFor()
    assert.equal(site.url(), origin + '#threshold')
    await site.locator('[data-op="clearLocal"]').click()
    assert.equal(site.url(), origin + '#refunds')
    assert.deepEqual(errors, [])
    console.log('Browser checks passed across ' + count + ' scenarios and five widths.')
  } finally {
    await browser.close()
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
