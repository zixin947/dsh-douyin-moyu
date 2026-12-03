import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserManager } from '../src/host/browser.js'
import { authStatus, exportPreferences, importPreferences } from '../src/host/auth.js'
import { getComments, getFeed } from '../src/host/douyin.js'
import { ORIGIN, pollPage } from '../src/host/page-data.js'

// Fixtures are fulfilled in this target before navigation, including the HTML.
// This exercises Chromium's actual Fetch/XHR and Cookie Store with no account.
async function serveFixtures(page, loggedIn, detailHtml) {
  const feed = { aweme_list: [{ aweme_id: '27', desc: 'fixture', video: { duration: 1200 } }] }
  const responses = new Map([
    ['/', '<script>fetch("/aweme/v1/web/tab/feed/")</script>'],
    ['/user/self', loggedIn ? '<script>fetch("/aweme/v1/web/user/profile/self/")</script>' : '<button data-e2e="top-login-button">登录</button>'],
    ['/video/27', detailHtml ?? '<button data-e2e="video-comment-icon" onclick="fetch(\'/aweme/v1/web/comment/list/?aweme_id=27\')">评论</button>'],
    ['/robots.txt', 'User-agent: *'],
    ['/aweme/v1/web/tab/feed/', feed],
    ['/aweme/v1/web/user/profile/self/', { status_code: 0, user: { uid: '27', nickname: 'fixture' } }],
    ['/aweme/v1/web/comment/list/', { comments: [{ cid: '1', text: '很好', digg_count: 3 }] }],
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

test('Chrome reads server-rendered comments on the requested video including author, emoji and displayed likes', {
  skip: process.env.MOYU_TEST_CHROME !== '1', timeout: 25_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-rendered-comments-'))
  const manager = new BrowserManager({ dataDir: dir })
  const row = (name, text, likes, attrs = '') => '<div data-e2e="comment-item" ' + attrs + '><div class="comment-item-info-wrap">' +
    '<a href="/user/' + name + '">' + name + '</a></div><div><span>' + text + '</span></div>' +
    '<div class="comment-item-stats-container"><p><span>' + likes + '</span></p></div></div>'
  const html = '<div data-e2e="comment-list">' + row('鱼', '雨后<img alt="[花]">', '1.2万') +
    row('猫', '第二条', '9', 'data-cid="14"') + row('隐藏', '旧评论', '2万', 'hidden') + '</div>'
  try {
    const items = await manager.run((running, signal) => running.withPage(async page => {
      await serveFixtures(page, true, html)
      return (await getComments(page, '27', 5, signal)).items
    }, signal, {activeInHeadless: true}))
    assert.deepEqual(items.map(c => [c.text, c.author.nickname, c.digg]), [['雨后[花]', '鱼', 12000], ['第二条', '猫', 9]])
    assert.match(items[0].id, /^visible-[a-f0-9]{24}$/)
    assert.equal(items[1].id, '14')
    await assert.rejects(manager.run((running, signal) => running.withPage(async page => {
      await serveFixtures(page, true, '<div role="dialog"><h2>登录抖音</h2></div>' + html)
      return getComments(page, '27', 5, signal)
    }, signal)), { code: 'not-logged-in' })
  } finally { await manager.dispose(); await rm(dir, { recursive: true, force: true }) }
})

test('real Chromium reads page data, login states and preference backup across a clean restart', {
  skip: process.env.MOYU_TEST_CHROME !== '1', timeout: 45_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-chromium-'))
  let manager = new BrowserManager({ dataDir: dir })
  const withFixture = (loggedIn, action) => manager.run((running, signal) => running.withPage(async page => {
    await serveFixtures(page, loggedIn)
    return action(page, signal)
  }, signal))
  try {
    assert.equal((await withFixture(true, authStatus)).user.nickname, 'fixture')
    assert.equal((await withFixture(false, authStatus)).status, 'login_required')
    assert.equal((await withFixture(true, (p, s) => getFeed(p, 5, s))).items[0].id, '27')
    assert.equal((await withFixture(true, (p, s) => getComments(p, '27', 5, s))).items[0].digg, 3)
    await withFixture(true, async (page, signal) => {
      await page.navigate(ORIGIN + '/robots.txt', signal)
      assert.ok(await pollPage(page, "location.origin === 'https://www.douyin.com'", signal))
      await page.evaluate("cookieStore.set({name:'dy_swidth',value:'1280',expires:Date.now()+600000})", signal)
      assert.deepEqual(await exportPreferences(page, dir, signal), { count: 1 })
    })
    await manager.dispose()
    manager = new BrowserManager({ dataDir: dir })
    await withFixture(true, async (page, signal) => {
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
