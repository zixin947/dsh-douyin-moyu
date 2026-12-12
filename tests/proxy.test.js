import test from 'node:test'
import assert from 'node:assert/strict'
import http, { request } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { isMediaUrl, MediaProxy } from '../src/host/proxy.js'

const source = 'https://v1.douyinvod.com/fixture.mp4'
const video = { id: '27', videoUrl: source }

test('the native media transport connects directly over TLS while global fetch uses the environment proxy', {
  skip: typeof http.setGlobalProxyFromEnv !== 'function',
}, async t => {
  let proxyConnections = 0
  const handshakes = []
  const origin = createTcpServer(socket => socket.once('data', data => {
    handshakes.push([data[0], data[5]]) // TLS handshake record, ClientHello
    socket.destroy()
  }))
  const trap = http.createServer()
  trap.on('connect', (_req, socket) => {
    proxyConnections++
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
  })
  for (const server of [origin, trap]) {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise(resolve => server.close(resolve)))
  }
  const proxyUrl = 'http://127.0.0.1:' + trap.address().port
  const url = 'https://127.0.0.1:' + origin.address().port + '/video'
  const restore = http.setGlobalProxyFromEnv({ HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, NO_PROXY: 'unused.invalid' })
  const media = new MediaProxy()
  try {
    await assert.rejects(fetch(url, { signal: AbortSignal.timeout(3000) }))
    assert.equal(proxyConnections, 1)
    assert.deepEqual(handshakes, [])
    // The test origin closes after ClientHello. The request must fail TLS there.
    await assert.rejects(media.fetchMedia(url, { method: 'GET', signal: AbortSignal.timeout(3000) }), { code: 'ECONNRESET' })
    assert.deepEqual(handshakes, [[22, 1]])
    assert.equal(proxyConnections, 1)
  } finally {
    restore()
    await media.dispose()
  }
})

test('media URL validation distinguishes exact HTTPS origins, suffixes, paths and ports', () => {
  for (const valid of [source, 'https://www.douyin.com/aweme/v1/play/?video_id=42']) assert.ok(isMediaUrl(valid))
  for (const denied of [null, [], 'invalid', 'http://v1.douyinvod.com/v', 'https://douyinvod.com.evil.example/v',
    'https://evildouyinvod.com/v', 'https://v1.douyinvod.com:444/v', 'https://x@v1.douyinvod.com/a',
    'https://www.douyin.com/other', 'https://127.0.0.1/aweme/v1/play/', 'file:///local', source + '#x']) {
    assert.equal(isMediaUrl(denied), false, String(denied))
  }
})

test('loopback relay streams GET ranges, HEAD and 416 with only the intended headers', async t => {
  const calls = []
  const proxy = new MediaProxy({ fetchMedia: async (url, options) => {
    calls.push({ url, method: options.method, headers: options.headers, credentials: options.credentials })
    if (options.headers.range === 'bytes=90-') return new Response(null, { status: 416, headers: { 'content-range': 'bytes */5' } })
    const partial = !!options.headers.range
    return new Response(options.method === 'HEAD' ? null : partial ? 'cde' : 'abcde', {
      status: partial ? 206 : 200, headers: { 'content-type': 'video/mp4', 'content-length': partial ? '3' : '5',
        'accept-ranges': 'bytes', ...(partial ? { 'content-range': 'bytes 2-4/5' } : {}), 'set-cookie': 'unrelated=1' },
    })
  } })
  t.after(() => proxy.dispose())
  proxy.remember([video])
  const { url } = await proxy.address('27')
  assert.equal(new URL(url).hostname, '127.0.0.1')
  const range = await fetch(url, { headers: { range: 'bytes=2-4', cookie: 'fixture=ignore', authorization: 'ignore', 'if-range': '"v1"' } })
  assert.equal(await range.text(), 'cde')
  assert.equal(range.status, 206)
  assert.equal(range.headers.get('content-range'), 'bytes 2-4/5')
  assert.equal(range.headers.get('set-cookie'), null)
  assert.deepEqual(calls[0], { url: source, method: 'GET', credentials: 'omit',
    headers: {
      'accept-encoding': 'identity',
      referer: 'https://www.douyin.com/',
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      range: 'bytes=2-4',
      'if-range': '"v1"',
    } })
  const head = await fetch(url, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), '5')
  assert.equal(await head.text(), '')
  const outside = await fetch(url, { headers: { range: 'bytes=90-' } })
  assert.equal(outside.status, 416)
  assert.equal(outside.headers.get('content-range'), 'bytes */5')
  assert.equal(await (await fetch(url)).text(), 'abcde')
})

test('unknown media, expired tickets, untrusted Host and malformed requests cannot initiate an upstream fetch', async t => {
  let now = 10
  const proxy = new MediaProxy({ now: () => now, fetchMedia: () => assert.fail('unexpected upstream request') })
  t.after(() => proxy.dispose())
  proxy.remember([video, { id: '99', videoUrl: 'https://127.0.0.1/secret' }])
  await assert.rejects(proxy.address('99'), { code: 'media-unavailable' })
  const { url, expiresAt } = await proxy.address('27')
  assert.equal((await fetch(url + '?url=' + encodeURIComponent(source))).status, 404)
  assert.equal((await fetch(url, { method: 'POST' })).status, 405)
  assert.equal((await fetch(url, { headers: { range: 'bytes=0-1,2-3' } })).status, 416)
  assert.equal((await fetch(url, { headers: { range: 'bytes=2-1' } })).status, 416)
  assert.equal((await fetch(url, { headers: { range: 'bytes=-0' } })).status, 416)
  const status = await new Promise((resolve, reject) => {
    request(url, { headers: { host: 'unrelated.example' } }, res => {
      res.resume()
      resolve(res.statusCode)
    }).on('error', reject).end()
  })
  assert.equal(status, 403)
  now = expiresAt
  assert.equal((await fetch(url)).status, 404)
  await assert.rejects(proxy.address('27'), { code: 'media-unavailable' })
})

test('upstream redirects are revalidated, denied media stays denied, and HTML is never served', async t => {
  let next = new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/private' } })
  const calls = []
  const proxy = new MediaProxy({ fetchMedia: async url => {
    calls.push(url)
    return next
  } })
  t.after(() => proxy.dispose())
  proxy.remember([video])
  const { url } = await proxy.address('27')
  assert.equal((await fetch(url)).status, 502)
  assert.deepEqual(calls, [source])
  next = new Response('denied', { status: 403 })
  const refused = await fetch(url)
  assert.equal(refused.status, 403)
  assert.equal(await refused.text(), '')
  const ticket = new URL(url).pathname.split('/').pop()
  assert.deepEqual(proxy.playbackStatus(video.id, ticket), { httpStatus: 403, relayStatus: 403 })
  assert.deepEqual(proxy.playbackStatus('999', ticket), { httpStatus: null, relayStatus: null })
  next = new Response('other', { headers: { 'content-type': 'text/html' } })
  assert.equal((await fetch(url)).status, 502)
  assert.deepEqual(proxy.playbackStatus(video.id, ticket), { httpStatus: 200, relayStatus: 502, reason: 'media-format' })
  assert.equal(calls.length, 3)
})

test('disposing the plugin aborts active media and releases its socket', async () => {
  const started = Promise.withResolvers()
  const aborted = Promise.withResolvers()
  const proxy = new MediaProxy({ fetchMedia: (_, { signal }) => new Promise((_, reject) => {
    started.resolve()
    signal.addEventListener('abort', () => { aborted.resolve(); reject(signal.reason) }, { once: true })
  }) })
  try {
    proxy.remember([video])
    const { url } = await proxy.address('27')
    const pending = fetch(url).catch(() => null)
    await started.promise
    await proxy.dispose()
    await aborted.promise
    await pending
    await assert.rejects(fetch(url))
  } finally {
    await proxy.dispose()
  }
})

test('a refreshed feed preserves active tickets and allowed redirects preserve Range', async t => {
  const redirected = 'https://v2.douyinvod.com/fixture.mp4'
  const requests = []
  const proxy = new MediaProxy({ fetchMedia: (url, init) => {
    requests.push([url, init.headers.range])
    if (url === source) return new Response(null, { status: 302, headers: { location: redirected } })
    return new Response('xy', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/5' } })
  } })
  t.after(() => proxy.dispose())
  proxy.remember([video])
  const original = await proxy.address(video.id)
  proxy.remember([{ ...video, videoUrl: redirected }])
  const fresh = await proxy.address(video.id)
  assert.notEqual(original.url, fresh.url)
  const response = await fetch(original.url, { headers: { range: 'bytes=0-1' } })
  assert.equal(await response.text(), 'xy')
  assert.deepEqual(requests, [[source, 'bytes=0-1'], [redirected, 'bytes=0-1']])
})
