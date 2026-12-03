import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHost } from '../src/host/index.js'
import { BrowserManager } from '../src/host/browser.js'
import { ORIGIN } from '../src/host/page-data.js'
import { hydratedFeed } from '../src/host/feed-page.js'

const chrome = { skip: process.env.MOYU_TEST_CHROME !== '1', timeout: 55_000 }
const id = '7381234567890123456'
const raw = { aweme_id: id, desc: '雨后', author: { nickname: '小鱼' }, statistics: { digg_count: 12 },
  video: { duration: 2500, play_addr: { url_list: ['https://v1.douyinvod.com/fixture.mp4'] } } }
const state = { props: { pageProps: { recommendation: { awemeList: [raw] } } } }
const script = (key, json) => '<script type="application/json" id="' + key + '">' + json + '</script>'

test('hydration reads only video fields from the recommendation branch and ignores unrelated records', () => {
  assert.deepEqual(hydratedFeed({ history: { aweme_list: [raw] }, search: { videoList: [raw] } }, 5), [])
  const root = { loaderData: { 'layout/(main)/page': { recommendFeed: { items: [
    { ...raw, is_ads: true }, { ...raw, cookie: 'private', author: { nickname: '作者', token: 'private' } }, raw,
  ] } } } }
  const rows = hydratedFeed(root, 3)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].aweme_id, id)
  assert.equal(rows[0].author.nickname, '作者')
  assert.doesNotMatch(JSON.stringify(rows), /private|cookie|token/)
})

// Serve every request within the temporary target. Host, browser mode, CDP and
// the site's actual fetch/visibility/wheel events run through their normal APIs.
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-recommend-'))
  const manager = new BrowserManager({ dataDir: dir })
  let documents, hits
  const browser = {
    get mode() { return manager.mode },
    run(op, options) {
      return manager.run((running, signal) => op({ mode: running.mode, withPage: (fn, active, opts) =>
        running.withPage(async page => {
          page.on('Fetch.requestPaused', ({ requestId, request }) => {
            const url = new URL(request.url)
            if (url.origin === ORIGIN) hits.push(url.pathname)
            const body = url.origin === ORIGIN ? documents[url.pathname] : null
            const json = body != null && typeof body !== 'string'
            void page.send('Fetch.fulfillRequest', { requestId, responseCode: body == null ? 404 : 200,
              responseHeaders: [{ name: 'content-type', value: (json ? 'application/json' : 'text/html') + '; charset=utf-8' }],
              body: Buffer.from(json ? JSON.stringify(body) : body || '').toString('base64') }).catch(() => {})
          })
          await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] }, active)
          return fn(page)
        }, active, opts) }, signal), options)
    },
    dispose: () => manager.dispose(),
  }
  const host = createHost({ dataDir: dir }, { browser })
  t.after(async () => { await host.dispose(); await rm(dir, { recursive: true, force: true }) })
  const read = async responses => {
    hits = []
    documents = responses
    const result = await host.handle('feed/list', { limit: 4 })
    return { result, hits }
  }
  read.media = awemeId => host.handle('media/url', { awemeId })
  return read
}

test('real Chrome reads the no-slash feed on visibility and uses encoded, JSON and route hydration with no API response', chrome, async t => {
  const read = await fixture(t)
  const endpoint = '/aweme/v1/web/tab/feed'
  const normal = await read({ '/': '<script>if (!document.hidden) fetch("' + endpoint + '")</script>',
    [endpoint]: { aweme_list: [raw] } })
  assert.equal(normal.result.value?.items[0].awemeId, id)
  assert.equal(normal.hits.filter(p => p === endpoint).length, 1)
  for (const html of [script('RENDER_DATA', encodeURIComponent(JSON.stringify(state))), script('__NEXT_DATA__', JSON.stringify(state)),
    '<script>window._ROUTER_DATA=' + JSON.stringify({ loaderData: { 'layout/(main)/page': { feedData: { videoList: [raw] } } } }) + '</script>']) {
    const { result, hits } = await read({ '/': html })
    assert.equal(result.value?.items[0].videoUrl, raw.video.play_addr.url_list[0], JSON.stringify(result.error))
    assert.equal(result.value.items[0].author.nickname, '小鱼')
    assert.equal(result.value.items[0].stats.digg, 12)
    assert.equal(hits.some(path => path.startsWith('/aweme/')), false)
  }
})

test('real Chrome returns the final video in a 32 MiB feed with heavily escaped metadata', chrome, async t => {
  const read = await fixture(t)
  const endpoint = '/aweme/v1/web/tab/feed'
  const bytes = 32 * 1024 * 1024
  const first = { ...raw, aweme_id: '22', video: { ...raw.video, bit_rate: [{ sticker_meta: '' }] } }
  const payload = { aweme_list: [first, raw] }
  const remaining = bytes - Buffer.byteLength(JSON.stringify(payload))
  first.video.bit_rate[0].sticker_meta = '\\'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2)
  assert.equal(Buffer.byteLength(JSON.stringify(payload)), bytes)
  const { result, hits } = await read({ '/': '<script>fetch("' + endpoint + '").then(r => r.json())</script>', [endpoint]: payload })
  assert.deepEqual(result.value?.items.map(clip => clip.id), ['22', id], JSON.stringify(result.error))
  assert.equal(result.value.items[1].videoUrl, raw.video.play_addr.url_list[0])
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 2048)
  assert.equal(hits.filter(path => path === endpoint).length, 1)
})

test('real Chrome projects a large encoded hydration script after skipping an oversized multibyte script', chrome, async t => {
  const read = await fixture(t)
  const html = '<script>' +
    'function state(id, value, encoded) { const s = document.createElement("script"); s.type = "application/json"; s.id = id;' +
    'const json = JSON.stringify(value); s.textContent = encoded ? encodeURIComponent(json) : json; document.head.append(s) }' +
    'state("RENDER_DATA", {extra:"海".repeat(11 * 1024 * 1024), aweme_list:[{aweme_id:"22", video:{}}]}, false);' +
    'state("__NEXT_DATA__", {extra:" ".repeat(11 * 1024 * 1024), props:' + JSON.stringify(state.props) + '}, true)' +
    '</script>'
  const { result, hits } = await read({ '/': html })
  assert.deepEqual(result.value?.items.map(clip => clip.id), [id], JSON.stringify(result.error))
  assert.equal(result.value.items[0].stats.digg, 12)
  assert.equal(result.value.items[0].videoUrl, raw.video.play_addr.url_list[0])
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024)
  assert.equal(hits.some(path => path.startsWith('/aweme/')), false)
})

test('one normal wheel or a visible recommendation tab can load lazy results; visible Jingxuan cards can stand alone', chrome, async t => {
  const read = await fixture(t)
  const endpoint = '/aweme/v1/web/module/feed'
  const lazy = await read({
    '/': '<main style="height:400px">推荐</main><script>document.querySelector("main").addEventListener("wheel",()=>{ if (!document.hidden) fetch("' + endpoint + '") })</script>',
    [endpoint]: { aweme_list: [raw] },
  })
  assert.equal(lazy.result.value?.items[0].awemeId, id, JSON.stringify(lazy.result.error))
  assert.equal(lazy.hits.filter(p => p === endpoint).length, 1)
  const click = await read({
    '/': '<nav><a href="/recommend">推荐</a></nav>', '/recommend': '<script>fetch("' + endpoint + '")</script>',
    [endpoint]: { aweme_list: [raw] },
  })
  assert.equal(click.result.value?.items[0].awemeId, id, JSON.stringify(click.result.error))
  assert.equal(click.hits.filter(p => p === '/recommend').length, 1)

  const { result, hits } = await read({ '/': '<script>location.replace("/jingxuan")</script>',
    '/jingxuan': '<main><aside><a href="/video/99"><img alt="无关"></a></aside><a href="/jingxuan?modal_id=' + id +
    '" title="可见推荐"><img alt="封面"></a><a href="https://other.invalid/video/82"><img alt="其他站"></a></main>',
    ['/video/' + id]: '<script>fetch("/aweme/v1/web/aweme/detail/?aweme_id=' + id + '")</script>',
    '/aweme/v1/web/aweme/detail/': { status_code: 0, aweme_detail: raw } })
  assert.deepEqual(result.value?.items.map(clip => clip.awemeId), [id], JSON.stringify(result.error))
  assert.equal(result.value.items[0].title, '可见推荐')
  assert.equal(result.value.items[0].watchUrl, ORIGIN + '/video/' + id)
  assert.equal(result.value.items[0].videoUrl, null)
  assert.equal(hits.some(path => path.startsWith('/video/')), false)
  assert.equal((await read.media('999')).error.code, 'moyu/media-unavailable')
  assert.equal(hits.includes('/video/999'), false)
  const ticket = await read.media(id)
  assert.match(ticket.value?.url, /^http:\/\/127\.0\.0\.1:\d+\/media\/[\w-]{32}$/)
  assert.equal((await read.media(id)).value.url, ticket.value.url)
  assert.equal(hits.filter(path => path === '/video/' + id).length, 1)
})

test('blocking dialogs and login redirects win over valid embedded video data; a toolbar sign-in button does not', chrome, async t => {
  const read = await fixture(t)
  const hydration = script('RENDER_DATA', JSON.stringify(state))
  const toolbar = await read({ '/': '<button data-e2e="top-login-button">登录</button>' + hydration })
  assert.equal(toolbar.result.value?.items[0].awemeId, id)
  const login = await read({ '/': '<script>location.replace("/login?return=fixture")</script>', '/login': hydration })
  assert.equal(login.result.error.code, 'moyu/not-logged-in')
  const modal = await read({ '/': '<div role="dialog"><h2>登录抖音</h2></div>' + hydration })
  assert.equal(modal.result.error.code, 'moyu/not-logged-in')
  const challenge = await read({ '/': '<div id="captcha-verify-container">安全验证</div>' + hydration })
  assert.equal(challenge.result.error.code, 'moyu/verification-required')
  assert.equal(challenge.result.error.details.kind, 'captcha')
  assert.ok(challenge.result.error.details.id)
})
