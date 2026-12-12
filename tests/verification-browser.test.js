import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserManager, createFrameBrowser } from '../src/host/browser.js'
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

for (const mode of process.platform === 'darwin' ? ['background', 'headless'] : ['headless']) {
  test('real Chrome closes an answered challenge, returns to ' + mode + ' and honors a new server challenge', {
    skip: !chrome || !display, timeout: 50_000,
  }, () => checkVerification(mode))
}

async function checkVerification(background) {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-verification-session-'))
  const browser = new BrowserManager({ dataDir: dir }, undefined, background)
  const gate = '<div data-e2e="captcha-dialog">安全验证</div>'
  const normal = '<main><article data-e2e="feed-active-video" data-aweme-id="771"><p data-e2e="video-desc">已显示的推荐</p></article></main>'
  const feedPath = '/aweme/v1/web/tab/feed'
  let apiRequests = 0, serverChallenge = false
  const wired = new WeakSet(), reads = []
  async function attach(page, manual) {
    if (wired.has(page)) return
    wired.add(page)
    await serve(page, url => {
      if (url.pathname === feedPath) {
        apiRequests++
        return serverChallenge ? { status_code: 1, verify_required: true } :
          { aweme_list: [{ aweme_id: '771', video: { duration: 1000 } }] }
      }
      if (url.pathname !== '/') return null
      if (!manual) return '<script>if(localStorage.getItem("moyu-fixture-cleared")){' +
        'fetch("' + feedPath + '?ticket=private").then(r => r.json())}else{' +
        'document.addEventListener("DOMContentLoaded",()=>document.body.insertAdjacentHTML("beforeend",' + JSON.stringify(gate) + '))}</script>'
      return '<title>安全验证 - 抖音</title>' + gate + '<script>' +
        'window.fixtureDocument = crypto.randomUUID();' +
        'window.addEventListener("moyu-fixture-released", () => {' +
        'localStorage.setItem("moyu-fixture-cleared","1");' +
        'document.querySelector("[data-e2e=captcha-dialog]").style.opacity = "0";' +
        'document.body.insertAdjacentHTML("beforeend",' + JSON.stringify(normal) + '); });</script>'
    })
  }
  const host = createHost({ dataDir: dir }, { browser, readers: { async getFeed(page, limit, signal) {
    await attach(page, false)
    reads.push(page.targetId)
    return getFeed(page, limit, signal)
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
    const active = await host.handle('browser/verify/finish', { id })
    assert.equal(active.error.code, 'moyu/verification-required')
    assert.equal(active.error.details.id, id)
    const updated = host.handle('sidebar/updates', { sessionId: 'fixture', verificationVersion: active.error.details.version })
    await manualPage.evaluate('dispatchEvent(new Event("moyu-fixture-released"))')
    assert.equal((await updated).value.verification, null)
    const feed = await host.handle('feed/list', { limit: 2 })
    assert.equal(feed.value?.items[0].awemeId, '771', JSON.stringify(feed.error))
    assert.equal(manualPage.signal.aborted, true)
    assert.notEqual(reads.at(-1), manualPage.targetId)
    assert.equal(browser.mode, background)
    const state = await browser.run(async (r, signal) => ({ pid: r.child.pid,
      pages: (await r.connection.send('Target.getTargets', {}, { signal })).targetInfos.filter(t => t.type === 'page') }))
    if (background === 'background') {
      assert.equal(state.pid, manualPid)
      assert.deepEqual(state.pages, [])
    } else assert.notEqual(state.pid, manualPid)
    assert.equal((await host.handle('settings/status')).value.verification, null)

    serverChallenge = true
    const fresh = await host.handle('feed/list', {})
    assert.equal(fresh.error?.code, 'moyu/verification-required', JSON.stringify({ fresh, apiRequests }))
    assert.notEqual(fresh.error.details.id, id)
    assert.equal(fresh.error.details.opened, false)
    assert.deepEqual(fresh.error.details.reason, { source: 'response', match: feedPath })
    assert.doesNotMatch(JSON.stringify(fresh.error.details), /ticket|private/)
    const still = await host.handle('feed/list', {})
    assert.equal(still.error.details.id, fresh.error.details.id)
    assert.equal(apiRequests, 2)
  } finally { await host.dispose(); await rm(dir, { recursive: true, force: true }) }
}

test('real Chrome leaves a pending website sign-in open and closes it after the account UI appears', {
  skip: !chrome || !display, timeout: 30_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-website-login-'))
  const background = process.platform === 'darwin' ? 'background' : 'headless'
  const browser = new BrowserManager({ dataDir: dir }, undefined, background)
  const frames = createFrameBrowser({})
  const host = createHost({ dataDir: dir }, { browser, frameBrowser: frames })
  const markup = '<div role="dialog"><h2>扫码登录</h2></div>' +
    '<script>window.addEventListener("moyu-fixture-signed-in",()=>{' +
    'document.querySelector("[role=dialog]").remove();' +
    'document.body.insertAdjacentHTML("beforeend",\'<p data-e2e="user-info">fixture</p>\'); });</script>'
  try {
    const page = await browser.run(async (r, signal) => {
      const p = await r.primaryPage(signal)
      await serve(p, url => url.pathname === '/user/self' ? markup : null)
      return p
    }, { mode: 'headed' })
    assert.equal((await host.handle('browser/login')).value.mode, 'headed')
    assert.equal((await host.handle('browser/login/status')).value.status, 'pending')
    await frames.run((r, signal) => r.withPage(async p => {
      assert.equal(r.mode, 'headless')
      assert.notEqual(p.connection, page.connection)
      assert.equal(await p.evaluate('document.visibilityState', signal), 'visible')
    }, signal, { decodeVideo: true }))
    assert.equal(page.signal.aborted, false)
    const closed = new Promise(resolve => page.signal.addEventListener('abort', resolve, { once: true }))
    await page.evaluate('dispatchEvent(new Event("moyu-fixture-signed-in"))')
    await closed
    assert.equal((await browser.run(r => r.mode)), background)
    assert.equal((await host.handle('browser/login/status')).value.status, 'ready')
  } finally { await host.dispose(); await rm(dir, { recursive: true, force: true }) }
})
