import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { getComments, getFeed, parseComments, parseFeed, searchVideos, videoDetail } from '../src/host/douyin.js'
import { parseSelf } from '../src/host/auth.js'
import { parseDanmaku } from '../src/host/danmaku.js'
import { ORIGIN, readPageData } from '../src/host/page-data.js'
import { MAX_JSON_BYTES, RESOURCE_BUFFER_BYTES } from '../src/host/read-limits.js'
import { hydratedFeed } from '../src/host/feed-page.js'

const id = '7381234567890123456'
const raw = {
  aweme_id: id, desc: '雨后的傍晚', author: { nickname: '小鱼', sec_uid: 'author-fixture' },
  statistics: { digg_count: 12, comment_count: '3', share_count: 0 },
  video: { duration: 2500, cover: { url_list: ['https://p3.douyinpic.com/cover.jpg'] },
    play_addr: { url_list: ['https://unrelated.invalid/first', 'https://v1.douyinvod.com/clip.mp4'] } },
}

test('feed preserves IDs and units, drops duplicates, marks missing fields and provides an official watch URL', () => {
  const [clip, missing] = parseFeed({ aweme_list: [null, raw, raw, { ...raw, is_ads: true }, { aweme_id: '22', video: {} }] })
  assert.deepEqual(clip, { id, awemeId: id, title: raw.desc, desc: raw.desc, author: { id: 'author-fixture', nickname: '小鱼' },
    stats: { digg: 12, comment: 3, share: 0 }, videoUrl: 'https://v1.douyinvod.com/clip.mp4',
    coverUrl: 'https://p3.douyinpic.com/cover.jpg', duration: 2500, watchUrl: ORIGIN + '/video/' + id })
  assert.equal(missing.stats.comment, null)
  assert.equal(missing.videoUrl, null)
  assert.equal(missing.duration, null)
  assert.deepEqual(parseFeed({ aweme_list: [] }), [])
  assert.deepEqual(parseFeed({ aweme_list: null, has_more: 0 }), [])
  assert.throws(() => parseFeed({ status_code: 17 }), { code: 'site-rejected' })
  assert.throws(() => parseFeed({ data: {} }), { code: 'page-format' })
})

test('comments sort the received page and discard other videos and duplicate rows', () => {
  const first = { aweme_id: id, cid: '1', text: '第一条', user: { nickname: '鱼' }, digg_count: 2 }
  const top = { ...first, cid: '2', text: '另一条', digg_count: 20 }
  const result = parseComments({ comments: [first, first, { ...top, aweme_id: '123' }, null, top] }, id, 1)
  assert.deepEqual(result, [{ id: '2', text: '另一条', author: { id: '', nickname: '鱼' }, digg: 20 }])
  assert.deepEqual(parseComments({ comments: [] }, id), [])
  assert.deepEqual(parseComments({ comments: null, has_more: 0 }, id), [])
})

test('native playback prefers an offered progressive AVC file for DASH videos in API and hydration data', () => {
  const mp4 = 'https://v1.douyinvod.com/standalone.mp4'
  const video = { ...raw.video, format: 'dash', bit_rate: [
    { format: 'dash', is_h265: 0, play_addr: raw.video.play_addr },
    { format: 'mp4', is_h265: 0, play_addr: { url_list: [mp4] } },
  ] }
  const json = { aweme_list: [{ ...raw, video }] }
  assert.equal(parseFeed(json)[0].videoUrl, mp4)
  assert.equal(parseFeed({ aweme_list: hydratedFeed(json, 1) })[0].videoUrl, mp4)
})

test('rendered comments wait for a matching network request and cannot replace its refusal', async () => {
  const url = ORIGIN + '/aweme/v1/web/comment/list/?aweme_id=' + id
  const page = fixturePage(p => {
    p.events.emit('Network.requestWillBeSent', { requestId: 'pending', type: 'XHR', request: { url } })
    setTimeout(() => { p.response('pending', url, 403); p.finish('pending') }, 20)
  })
  page.evaluate = async expression => expression.includes('function commentDocument') ?
    [{ cid: '1', text: '已有评论', user: {nickname: '作者'}, digg_count: 1 }] : null
  await assert.rejects(getComments(page, id, 3), { code: 'site-denied' })
})

test('only a successful self response with an identified account establishes login', () => {
  assert.deepEqual(parseSelf({ status_code: 0, user: { uid: '7', nickname: '小鱼', unrelated: 'ignored' } }),
    { status: 'authenticated', loggedIn: true, user: { id: '7', nickname: '小鱼' } })
  assert.equal(parseSelf({ status_code: 1, user: { uid: '7', nickname: '小鱼' } }), null)
  assert.equal(parseSelf({ status_code: 0, user: { uid: '0', nickname: '访客' } }), null)
  assert.equal(parseSelf({ is_login: false }).status, 'login_required')
})

function fixturePage(navigate, data = { aweme_list: [raw] }) {
  const events = new EventEmitter()
  const reads = []
  return {
    reads, events, signal: new AbortController().signal,
    on(event, listener) { events.on(event, listener); return () => events.off(event, listener) },
    async send(method, args) {
      if (method === 'Network.enable') return {}
      assert.equal(method, 'Network.getResponseBody')
      reads.push(args.requestId)
      return { base64Encoded: true, body: Buffer.from(JSON.stringify(data)).toString('base64') }
    },
    navigate(url) { return navigate(this, url) },
    async evaluate() { return true },
    response(requestId, url, status = 200) {
      events.emit('Network.responseReceived', { requestId, type: 'XHR', response: { url, status } })
    },
    finish(requestId) { events.emit('Network.loadingFinished', { requestId, encodedDataLength: 128 }) },
  }
}

// Put the useful fields last, so reading a truncated prefix cannot pass.
function sizedJson(fields, bytes) {
  const prefix = '{"recommendation_metadata":"'
  const suffix = '",' + JSON.stringify(fields).slice(1)
  const room = bytes - Buffer.byteLength(prefix + suffix)
  return prefix + '海'.repeat(Math.floor(room / 3)) + ' '.repeat(room % 3) + suffix
}

const feedEndpoint = '/aweme/v1/web/tab/feed'
function responsePage(body, { path = feedEndpoint, base64 = false, transfer = 0, chunks = [], status = 200 } = {}) {
  const page = fixturePage(p => {
    const requestId = 'matched'
    p.events.emit('Network.responseReceived', { requestId, type: 'Fetch',
      response: { url: ORIGIN + path, status, mimeType: 'application/json' } })
    for (const dataLength of chunks) p.events.emit('Network.dataReceived', { requestId, dataLength })
    p.events.emit('Network.loadingFinished', { requestId, encodedDataLength: transfer })
  })
  page.send = async (method, args) => {
    if (method === 'Network.enable') {
      assert.ok(args.maxResourceBufferSize >= MAX_JSON_BYTES)
      assert.ok(args.maxTotalBufferSize >= args.maxResourceBufferSize)
      return {}
    }
    assert.equal(method, 'Network.getResponseBody')
    page.reads.push(args.requestId)
    return { body: base64 ? Buffer.from(body).toString('base64') : body, base64Encoded: base64 }
  }
  page.evaluate = async () => null
  return page
}

test('feed accepts 32 MiB of decoded UTF-8 in both text and base64 CDP replies', async () => {
  const bytes = 32 * 1024 * 1024
  const body = sizedJson({ aweme_list: [raw] }, bytes)
  assert.equal(Buffer.byteLength(body), bytes)
  for (const options of [{ transfer: bytes + 512, chunks: [bytes / 2, bytes / 2] }, { base64: true, transfer: 4096 }]) {
    const page = responsePage(body, options)
    const value = await getFeed(page, 1)
    assert.deepEqual(value.items, parseFeed({ aweme_list: [raw] }))
    assert.ok(Buffer.byteLength(JSON.stringify(value)) < 2048)
    assert.deepEqual(page.reads, ['matched'])
    assert.deepEqual(page.events.eventNames(), [])
  }
})

test('oversized decoded bodies and transfers report their byte limits and preserve an HTTP denial', async () => {
  const over = MAX_JSON_BYTES + 1
  const actual = sizedJson({ aweme_list: [raw] }, over)
  for (const [page, sizeKind, observedBytes, limitBytes, reads] of [
    [responsePage(actual, { transfer: 128 }), 'decoded', over, MAX_JSON_BYTES, ['matched']],
    [responsePage('', { chunks: [MAX_JSON_BYTES, 1] }), 'decoded', over, MAX_JSON_BYTES, []],
    [responsePage('', { transfer: RESOURCE_BUFFER_BYTES + 1 }), 'transfer', RESOURCE_BUFFER_BYTES + 1, RESOURCE_BUFFER_BYTES, []],
  ]) {
    await assert.rejects(getFeed(page, 1), error => {
      assert.equal(error.code, 'page-format')
      assert.equal(error.details.reason, 'response-too-large')
      assert.equal(error.details.sizeKind, sizeKind)
      assert.equal(error.details.observedBytes, observedBytes)
      assert.equal(error.details.limitBytes, limitBytes)
      return true
    })
    assert.deepEqual(page.reads, reads)
    assert.deepEqual(page.events.eventNames(), [])
  }
  const denied = responsePage('', { status: 403, chunks: [over] })
  await assert.rejects(getFeed(denied, 1), { code: 'site-denied' })
  assert.deepEqual(denied.reads, [])
})

test('search, detail and comments also read complete responses larger than the former 2 MiB limit', async () => {
  const bytes = 3 * 1024 * 1024
  const page = (path, fields) => responsePage(sizedJson(fields, bytes), { path, transfer: bytes })
  const search = await searchVideos(page('/aweme/v1/web/search/item/?keyword=rain', { data: [{ aweme_info: raw }] }), 'rain', 1)
  assert.equal(search.items[0].awemeId, id)
  const detail = await videoDetail(page('/aweme/v1/web/aweme/detail/?aweme_id=' + id, { aweme_detail: raw }), id)
  assert.equal(detail.title, raw.desc)
  const comments = await getComments(page('/aweme/v1/web/comment/list/?aweme_id=' + id, {
    comments: [{ cid: '88', aweme_id: id, text: '雨后', digg_count: 7 }],
  }), id, 1)
  assert.equal(comments.items[0].digg, 7)
})

test('network capture waits for completion and reads only the expected official feed', async () => {
  const page = fixturePage((p, url) => {
    assert.equal(url, ORIGIN + '/?recommend=1')
    p.response('foreign', 'https://www.douyin.com.example/aweme/v1/web/feed/')
    p.finish('foreign')
    p.response('other', ORIGIN + '/unrelated')
    p.finish('other')
    p.response('right', ORIGIN + '/aweme/v1/web/tab/feed/')
    assert.deepEqual(p.reads, [])
    p.finish('right')
  })
  const feed = await getFeed(page, 1)
  assert.equal(feed.items[0].id, id)
  assert.deepEqual(page.reads, ['right'])
  assert.deepEqual(page.events.eventNames(), [])
})

test('comments bind the actual response video ID before reading its body', async () => {
  const path = ORIGIN + '/aweme/v1/web/comment/list/?aweme_id='
  const page = fixturePage(p => {
    p.response('wrong', path + '12')
    p.finish('wrong')
    p.response('right', path + id)
    p.finish('right')
  }, { comments: [] })
  assert.deepEqual(await getComments(page, id, 5), { items: [], sort: 'likes_on_page' })
  assert.deepEqual(page.reads, ['right'])
})

test('denial, no matching response and cancellation remain distinguishable from an empty feed', async () => {
  const options = { url: ORIGIN, matches: () => true, select: data => data, timeoutMs: 15 }
  for (const [code, status] of [['site-denied', 403], ['site-rate-limited', 429]]) {
    const denied = fixturePage(p => p.response('blocked', ORIGIN, status))
    await assert.rejects(readPageData(denied, options), { code })
    assert.deepEqual(denied.reads, [])
    assert.deepEqual(denied.events.eventNames(), [])
  }
  const idle = fixturePage(() => {})
  await assert.rejects(readPageData(idle, options), { code: 'data-unavailable' })
  const controller = new AbortController()
  const pending = readPageData(idle, options, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.deepEqual(idle.events.eventNames(), [])
})

test('feed admits official API variants with or without trailing slash, including a JSON preload, and ignores unrelated feeds', async () => {
  for (const [origin, path, type] of [
    [ORIGIN, '/aweme/v1/web/tab/feed', 'XHR'], [ORIGIN, '/aweme/v2/web/module/feed', 'Fetch'],
    [ORIGIN, '/aweme/v1/web/feed', 'Other'], ['https://douyin.com', '/aweme/v1/web/recommend/feed/', 'XHR'],
  ]) {
    const p = fixturePage(page => {
      for (const [i, url] of ['https://www.douyin.com.example/aweme/v1/web/feed', ORIGIN + '/aweme/v1/web/follow/feed',
        ORIGIN + '/aweme/v1/web/feed/comment/', ORIGIN + '/aweme/v1/web/feed-for-you'].entries()) {
        page.response('ignore' + i, url); page.finish('ignore' + i)
      }
      page.events.emit('Network.responseReceived', { requestId: 'good', type, response: { url: origin + path + '?a=fixture', status: 200, mimeType: 'application/json' } })
      page.finish('good')
    }, { data: { awemeList: [raw] } })
    assert.equal((await getFeed(p, 3)).items[0].id, id)
    assert.deepEqual(p.reads, ['good'])
  }
})

test('explicit sign-in and captcha responses take precedence; ordinary denials and throttling stay distinct', async () => {
  const endpoint = ORIGIN + '/aweme/v1/web/feed'
  for (const [status, json, code] of [[401, {}, 'not-logged-in'], [200, { status_msg: '请先登录后再试' }, 'not-logged-in'],
    [200, { need_login: true }, 'not-logged-in'], [403, { status_msg: '安全验证' }, 'verification-required'],
    [403, {}, 'site-denied'], [429, {}, 'site-rate-limited']]) {
    const page = fixturePage(p => {
      p.events.emit('Network.responseReceived', { requestId: 'gate', type: 'Fetch',
        response: { url: endpoint, status, mimeType: 'application/json' } })
      p.finish('gate')
    }, json)
    await assert.rejects(getFeed(page, 1), { code })
  }
})

test('timeouts include bounded page and route diagnostics, with queries, fragments and dynamic path values omitted', async () => {
  const page = fixturePage(p => {
    for (const url of [ORIGIN + '/aweme/v1/web/changed_feed/?ticket=PRIVATE', ORIGIN + '/aweme/v1/web/other/123456789?code=PRIVATE',
      'https://www.douyin.com.example/aweme/v1/web/foreign/', ORIGIN + '/unrelated']) {
      p.events.emit('Network.requestWillBeSent', { type: 'Fetch', request: { url } })
    }
  })
  await assert.rejects(readPageData(page, { url: ORIGIN + '/?recommend=1', matches: () => false, select: data => data,
    timeoutMs: 45, inspectDocument: async () => ({ pageUrl: ORIGIN + '/jingxuan?ticket=PRIVATE#PRIVATE',
      pageTitle: '精选\n首页', visibility: 'visible' }) }), e => {
    assert.equal(e.code, 'data-unavailable')
    assert.deepEqual(e.details, { requestedUrl: ORIGIN + '/', pageUrl: ORIGIN + '/jingxuan', pageTitle: '精选 首页', visibility: 'visible',
      apiPaths: ['/aweme/v1/web/changed_feed/', '/aweme/v1/web/other/…'], trigger: null })
    assert.doesNotMatch(JSON.stringify(e.details), /PRIVATE|123456789|foreign/)
    return true
  })
  assert.deepEqual(page.reads, [])
  assert.deepEqual(page.events.eventNames(), [])
})

test('unrecognized API payload can yield to a valid subsequent feed response', async () => {
  const p = fixturePage(page => {
    page.response('old-shape', ORIGIN + '/aweme/v1/web/feed'); page.finish('old-shape')
    setTimeout(() => { page.response('valid', ORIGIN + '/aweme/v1/web/tab/feed'); page.finish('valid') }, 8)
  })
  p.send = async (method, { requestId }) => method === 'Network.enable' ? {} :
    { body: JSON.stringify(requestId === 'valid' ? { aweme_list: [raw] } : { experimentalEnvelope: true }) }
  assert.equal((await getFeed(p, 1)).items[0].id, id)
})

test('a previously displayed card cannot override a real document refusal on a resumed read', async () => {
  for (const [status, code] of [[401, 'not-logged-in'], [403, 'site-denied'], [429, 'site-rate-limited']]) {
    const page = fixturePage(() => assert.fail('a refused document was navigated'))
    const send = page.send.bind(page)
    page.send = (method, args) => method === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'main', loaderId: 'current' } } } : send(method, args)
    await assert.rejects(readPageData(page, { url: ORIGIN + '/?recommend=1', matches: () => true, select: () => null, displayedFeed: true,
      inspectDocument: async () => ({ pageUrl: ORIGIN + '/', httpStatus: status, value: { items: [raw] } }) }), { code })
  }
})

test('a late verification reply from a previous document cannot reopen a gate on the current page', async () => {
  const endpoint = ORIGIN + '/aweme/v1/web/feed/'
  const page = fixturePage(p => {
    p.events.emit('Network.requestWillBeSent', { type: 'Document', frameId: 'tab', loaderId: 'current',
      requestId: 'main', request: { url: ORIGIN + '/?recommend=1' } })
    for (const [requestId, loaderId] of [['late', 'former'], ['ok', 'current']]) {
      p.events.emit('Network.responseReceived', { requestId, frameId: 'tab', loaderId, type: 'Fetch',
        response: { url: endpoint, status: requestId === 'late' ? 403 : 200, mimeType: 'application/json' } })
      p.finish(requestId)
    }
  })
  assert.equal((await getFeed(page, 1)).items[0].awemeId, id)
  assert.deepEqual(page.reads, ['ok'])
})

test('on a retained tab, wait for the current business response before accepting cards already in the DOM', async () => {
  const endpoint = ORIGIN + '/aweme/v1/web/feed'
  const page = fixturePage(p => {
    p.response('pending', endpoint)
    setTimeout(() => p.finish('pending'), 25)
  }, { status_msg: '请完成安全验证' })
  await assert.rejects(readPageData(page, { url: ORIGIN + '/?recommend=1', matches: () => true, select: json => json, timeoutMs: 1000,
    inspectDocument: async () => ({ pageUrl: ORIGIN + '/', value: { items: [raw] } }) }), e => {
    assert.equal(e.code, 'verification-required')
    assert.deepEqual(e.reason, { source: 'response', match: '/aweme/v1/web/feed' })
    return true
  })
})

test('native danmaku are bound to the requested video, deduplicated and limited to display data', () => {
  const row = { item_id: '123', danmaku_id: 'more-than-a-safe-integer', text: ' 官方弹幕 ', offset_time: 12, user_id: 'private' }
  const result = parseDanmaku({ status_code: 0, danmaku_list: [row, row, { ...row, danmaku_id: 'ad', is_ad: true },
    { ...row, danmaku_id: 'other', item_id: '321' }, { ...row, danmaku_id: 'first', offset_time: 0, text: '先出现' }] }, '123', 20)
  assert.deepEqual(result, [{ id: 'first', text: '先出现', offsetMs: 0 }, { id: row.danmaku_id, text: '官方弹幕', offsetMs: 12 }])
  assert.deepEqual(parseDanmaku({ status_code: 0, danmaku_list: [] }, '123', 1), [])
  assert.equal(parseDanmaku({ status_code: 1, danmaku_list: [] }, '123', 1), null)
})
