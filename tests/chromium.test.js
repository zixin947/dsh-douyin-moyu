import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserManager } from '../src/host/browser.js'
import { exportPreferences, importPreferences } from '../src/host/preferences.js'
import { getFeed } from '../src/host/douyin.js'
import { ORIGIN, pollPage } from '../src/host/page-data.js'

// Fixtures are fulfilled in this target before navigation, including the HTML.
// This exercises Chromium's actual Fetch/XHR and Cookie Store with no account.
async function serveFixtures(page, homePage) {
  const feed = { aweme_list: [{ aweme_id: '27', desc: 'fixture', video: { duration: 1200 } }] }
  const responses = new Map([
    ['/', homePage ?? '<script>fetch("/aweme/v1/web/tab/feed/")</script>'],
    ['/robots.txt', 'User-agent: *'],
    ['/aweme/v1/web/tab/feed/', feed],
  ])
  page.on('Fetch.requestPaused', ({ requestId, request }) => {
    const url = new URL(request.url)
    const body = url.origin === ORIGIN && responses.get(url.pathname)
    const json = typeof body === 'object'
    void page.send('Fetch.fulfillRequest', {
      requestId, responseCode: body ? 200 : 404,
      responseHeaders: [{ name: 'Content-Type', value: (json ? 'application/json' : 'text/html') + '; charset=utf-8' }],
      body: Buffer.from(json ? JSON.stringify(body) : body || '').toString('base64'),
    }).catch(() => {}) // Closing this target cancels pending favicon requests.
  })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
}

test('real Chromium reads feed data and preference backup across a clean restart', {
  skip: process.env.MOYU_TEST_CHROME !== '1', timeout: 45_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-chromium-'))
  let manager = new BrowserManager({ dataDir: dir })
  const withFixture = action => manager.run((running, signal) => running.withPage(async page => {
    await serveFixtures(page)
    return action(page, signal)
  }, signal))
  try {
    assert.equal((await withFixture((p, s) => getFeed(p, 5, s))).items[0].id, '27')
    await withFixture(async (page, signal) => {
      await page.navigate(ORIGIN + '/robots.txt', signal)
      assert.ok(await pollPage(page, "location.origin === 'https://www.douyin.com'", signal))
      await page.evaluate("cookieStore.set({name:'dy_swidth',value:'1280',expires:Date.now()+600000})", signal)
      assert.deepEqual(await exportPreferences(page, dir, signal), { count: 1 })
    })
    await manager.dispose()
    manager = new BrowserManager({ dataDir: dir })
    await withFixture(async (page, signal) => {
      await page.navigate(ORIGIN + '/robots.txt', signal)
      assert.ok(await pollPage(page, "location.origin === 'https://www.douyin.com'", signal))
      assert.equal(await page.evaluate("cookieStore.get('dy_swidth').then(c => c?.value)", signal), '1280')
      await page.evaluate("cookieStore.delete('dy_swidth')", signal)
      assert.deepEqual(await importPreferences(page, dir, signal), { count: 1 })
      assert.equal(await page.evaluate("cookieStore.get('dy_swidth').then(c => c?.value)", signal), '1280')
      assert.ok(await page.evaluate("cookieStore.get('dy_swidth').then(c => c.expires > Date.now())", signal))
    })
  } finally {
    await manager.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('a self-clearing recommendation interstitial continues, while a persistent site gate stays blocked', {
  skip: process.env.MOYU_TEST_CHROME !== '1', timeout: 18_000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-passive-gate-'))
  const browser = new BrowserManager({ dataDir: dir })
  t.after(async () => { await browser.dispose(); await rm(dir, { recursive: true, force: true }) })
  const probe = html => browser.run((running, signal) => running.withPage(async page => {
    await serveFixtures(page, html)
    return getFeed(page, 5, signal)
  }, signal, { activeInHeadless: true }))
  const clear = '<title>验证码中间页</title><script>setTimeout(()=>{document.title="抖音";fetch("/aweme/v1/web/tab/feed/")},250)</script>'
  assert.equal((await probe(clear)).items[0].id, '27')
  await assert.rejects(probe('<title>验证码中间页</title>'), { code: 'verification-required' })
})
