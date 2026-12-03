import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserManager } from '../src/host/browser.js'
import { createHost } from '../src/host/index.js'
import { getFeed } from '../src/host/douyin.js'
import { ORIGIN, pollPage } from '../src/host/page-data.js'
import { pageChallenge } from '../src/host/verification.js'

const chrome = process.env.MOYU_TEST_CHROME === '1'
const display = process.platform !== 'linux' || !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)

// Every request made by this temporary target is fulfilled locally. Only
// these fixtures implement the test's release event and business API responses.
async function serve(page, content) {
  page.on('Fetch.requestPaused', ({ requestId, request }) => {
    const url = new URL(request.url)
    const body = url.origin === ORIGIN ? content(url) : null
    const json = body != null && typeof body !== 'string'
    void page.send('Fetch.fulfillRequest', { requestId, responseCode: body == null ? 404 : 200,
      responseHeaders: [{ name: 'content-type', value: (json ? 'application/json' : 'text/html') + ';charset=utf-8' },
        { name: 'cache-control', value: 'no-store' }],
      body: Buffer.from(json ? JSON.stringify(body) : body || '').toString('base64') }).catch(() => {})
  })
  await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
}

test('visible verification evidence distinguishes real gates from transparent, empty, offscreen and completed UI', {
  skip: !chrome, timeout: 35_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-verification-dom-'))
  const manager = new BrowserManager({ dataDir: dir })
  try {
    await manager.run((running, signal) => running.withPage(async page => {
      let markup
      await serve(page, () => markup)
      async function sample(html, path = '/') {
        markup = '<!doctype html><meta charset="utf-8">' + html + '<i id="fixture-ready"></i>'
        await page.navigate(ORIGIN + path, signal)
        assert.ok(await pollPage(page, 'document.readyState === "complete" && !!document.querySelector("#fixture-ready")', signal))
        return pageChallenge(page, signal)
      }
      const obsolete = '<section style="opacity:0"><div id="captcha_container">安全验证</div></section>' +
        '<div style="height:0;width:0" data-e2e="captcha-dialog"></div>' +
        '<div id="captcha-verify-container" style="height:60px"><span style="visibility:hidden">滑块验证</span><script type="text/plain">captcha</script></div>' +
        '<dialog open aria-hidden="true" aria-label="安全验证"></dialog><section role="dialog" aria-label="安全验证" style="height:28px"></section>' +
        '<iframe title="安全验证" src="about:blank"></iframe><div style="position:absolute;left:-8000px" data-e2e="captcha-verify">安全验证</div>'
      assert.equal(await sample('<title>安全验证 - 抖音</title><article>已展示的视频</article>' + obsolete), null)
      assert.deepEqual(await sample('<div data-e2e="captcha-dialog">请完成安全验证</div>'), { kind: 'captcha', reason: { source: 'element', match: '[data-e2e="captcha-dialog"]' } })
      assert.deepEqual(await sample('<h1>请检查</h1>', '/verifycenter/test?ticket=private'), { kind: 'captcha', reason: { source: 'url', match: '/verifycenter/' } })
      assert.equal(await sample('<section role="dialog"><h2>安全验证</h2><p role="status">验证通过</p></section>' + obsolete, '/verifycenter/result'), null)
      assert.equal(await sample('<div>验证成功</div><button>返回抖音</button>', '/verifycenter/result'), null)
      assert.deepEqual(await sample('<h2 role="status">验证通过</h2><div data-e2e="captcha-dialog"><input aria-label="验证码"></div>', '/verifycenter/result'),
        { kind: 'captcha', reason: { source: 'element', match: '[data-e2e="captcha-dialog"]' } })
      assert.deepEqual(await sample('<title>身份验证 - 抖音</title>'), { kind: 'login-verification', reason: { source: 'title', match: '身份验证' } })
    }, signal, { activeInHeadless: true }))
  } finally { await manager.dispose(); await rm(dir, { recursive: true, force: true }) }
})

test('manual confirmation keeps the real headed PID, tab and displayed document; a new server challenge still blocks', {
  skip: !chrome || !display, timeout: 50_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-verification-session-'))
  const browser = new BrowserManager({ dataDir: dir })
  const gate = '<div data-e2e="captcha-dialog">安全验证</div>'
  const normal = '<main><article data-e2e="feed-active-video" data-aweme-id="771"><p data-e2e="video-desc">已显示的推荐</p></article></main>'
  const feedPath = '/aweme/v1/web/tab/feed'
  let normalLoads = 0, apiRequests = 0, serverChallenge = false
  const wired = new WeakSet(), reads = []
  async function attach(page, manual) {
    if (wired.has(page)) return
    wired.add(page)
    await serve(page, url => {
      if (url.pathname === feedPath) {
        apiRequests++
        return { status_code: 1, verify_required: true }
      }
      if (url.pathname !== '/') return null
      if (!manual) return gate
      normalLoads++
      if (serverChallenge) return normal + '<script>fetch("' + feedPath + '?ticket=private").then(r => r.json())</script>'
      return '<title>安全验证 - 抖音</title>' + gate + '<script>' +
        'window.fixtureDocument = crypto.randomUUID();' +
        'window.addEventListener("moyu-fixture-released", () => {' +
        'document.querySelector("[data-e2e=captcha-dialog]").style.opacity = "0";' +
        'document.body.insertAdjacentHTML("beforeend",' + JSON.stringify(normal) + '); });</script>'
    })
  }
  const host = createHost({ dataDir: dir }, { browser, readers: { async getFeed(page, limit, signal, displayed) {
    await attach(page, false)
    reads.push({ target: page.targetId, displayed })
    return getFeed(page, limit, signal, displayed)
  } } })
  let manualPid, manualPage
  try {
    const blocked = await host.handle('feed/list', {})
    assert.equal(blocked.error.code, 'moyu/verification-required')
    assert.equal(blocked.error.details.reason.source, 'element')
    const id = blocked.error.details.id
    // Install the local fixture on the actual headed primary target before the
    // public open action navigates it. No personal window or profile is used.
    await browser.run(async (running, signal) => {
      manualPid = running.child.pid
      manualPage = await running.primaryPage(signal)
      await attach(manualPage, true)
    }, { mode: 'headed' })
    assert.equal((await host.handle('browser/verify', { id })).value.opened, true)
    assert.ok(await pollPage(manualPage, '!!window.fixtureDocument', new AbortController().signal))
    const identity = () => manualPage.evaluate('({ document: window.fixtureDocument, userAgent: navigator.userAgent })')
    const before = await identity()
    const active = await host.handle('browser/verify/finish', { id })
    assert.equal(active.error.code, 'moyu/verification-required')
    assert.equal(active.error.details.id, id)
    await manualPage.evaluate('dispatchEvent(new Event("moyu-fixture-released"))')
    const done = await host.handle('browser/verify/finish', { id })
    assert.equal(done.value?.mode, 'headed', JSON.stringify(done.error))
    const feed = await host.handle('feed/list', { limit: 2 })
    assert.equal(feed.value?.items[0].awemeId, '771', JSON.stringify(feed.error))
    assert.deepEqual(reads.at(-1), { target: manualPage.targetId, displayed: true })
    assert.equal(await browser.run(r => r.child.pid), manualPid)
    assert.deepEqual(await identity(), before)
    assert.equal(normalLoads, 1)
    assert.equal((await host.handle('settings/status')).value.verification, null)

    serverChallenge = true
    const fresh = await host.handle('feed/list', {})
    assert.equal(fresh.error?.code, 'moyu/verification-required', JSON.stringify({ fresh, normalLoads, apiRequests, reads }))
    assert.notEqual(fresh.error.details.id, id)
    assert.equal(fresh.error.details.opened, true)
    assert.deepEqual(fresh.error.details.reason, { source: 'response', match: feedPath })
    assert.doesNotMatch(JSON.stringify(fresh.error.details), /ticket|private/)
    const still = await host.handle('feed/list', {})
    assert.equal(still.error.details.id, fresh.error.details.id)
    assert.equal(apiRequests, 1)
    assert.equal((await host.handle('browser/verify/finish', { id: fresh.error.details.id })).value.mode, 'headed')
    const rejectedAgain = await host.handle('feed/list', {})
    assert.equal(rejectedAgain.error.code, 'moyu/verification-required')
    assert.equal(apiRequests, 2)
    assert.deepEqual(reads.at(-1), { target: manualPage.targetId, displayed: false })
    assert.equal(await browser.run(r => r.child.pid), manualPid)
  } finally { await host.dispose(); await rm(dir, { recursive: true, force: true }) }
})
