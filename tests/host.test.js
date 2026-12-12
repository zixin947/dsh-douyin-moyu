import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { checkFeedConnection } from '../src/host/connectivity.js'
import { apply, channel, createHost, inject, namespace } from 'dsh-douyin-moyu'

test('official playback opens only the selected known video on user request and ignores untrusted watch URLs', async t => {
  const opens = []
  const running = { mode: 'headed', withPage: fn => fn({}), watch: async url => { opens.push(url); return {mode:'headed'} } }
  const browser = { run: (fn, opts) => { opts.beforeStart?.(); return fn(running, new AbortController().signal) }, dispose() {} }
  const host = createHost({}, { browser, readers: { getFeed: async () => ({items:[{ id:'81', awemeId:'81', watchUrl:'https://unrelated.invalid', videoUrl:null }]}) } })
  t.after(() => host.dispose())
  assert.equal((await host.handle('browser/watch', { awemeId: '81' })).error.code, 'moyu/video-unavailable')
  assert.equal((await host.handle('feed/list')).ok, true)
  assert.deepEqual(opens, [])
  assert.deepEqual((await host.handle('browser/watch', { awemeId:'81' })).value, {mode:'headed'})
  assert.deepEqual(opens, ['https://www.douyin.com/video/81'])
})

test('function plugin registers its authenticated channel without starting Chrome and releases owned resources', async () => {
  assert.deepEqual(inject, ['connection'])
  const routes = new Map()
  let cleanup
  apply({
    inject() {},
    effect(register) { cleanup = register() },
    connection: { fetch: { register(route) { routes.set(route.path, route) } } },
  }, {})
  const route = routes.get(channel + '/' + namespace + 'browser/status')
  const request = () => new Request('http://localhost' + route.path, { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      type: 'client-request', rpcId: 'unit', method: namespace + 'browser/status', payload: {},
    }) })
  assert.deepEqual((await (await route.fetch(request())).json()).result, { ok: true, value: { mode: 'stopped' } })
  await cleanup()
  assert.equal((await (await route.fetch(request())).json()).result.error.code, 'moyu/disposed')
})

test('RPC validates payloads and cancellation before touching the browser', async t => {
  const host = createHost({}, { browser: { run() { throw Error('should not run') }, dispose() {} } })
  t.after(() => host.dispose())
  for (const [method, payload] of [
    ['feed/connection', { host: 'example.invalid' }],
    ['feed/list', { limit: 0 }], ['feed/list', { limit: 31 }], ['comments/list', { awemeId: 7381234567890123456 }],
    ['danmaku/list', { awemeId: '1', limit: 51 }], ['danmaku/list', { awemeId: '../account' }],
    ['comments/list', { awemeId: '../42' }], ['media/url', { url: 'https://untrusted.invalid' }],
    ['preferences/import', { path: '/some/file' }], ['auth/login', []],
  ]) {
    assert.equal((await host.handle(method, payload)).error.code, 'moyu/invalid-input')
  }
  assert.equal((await host.handle('feed/list', {}, AbortSignal.abort())).error.code, 'moyu/cancelled')
})

test('feed recovery verifies only the official TLS origin, closes on abort and reports no addresses', async () => {
  for (const condition of ['authorized', 'unauthorized', 'closed', 'offline', 'abort']) {
    const controller = new AbortController()
    const socket = new EventEmitter()
    let closed = 0
    socket.destroy = () => { closed++; socket.emit('close') }
    const reply = checkFeedConnection(controller.signal, options => {
      assert.deepEqual(options, { host: 'www.douyin.com', port: 443, servername: 'www.douyin.com', rejectUnauthorized: true })
      return socket
    })
    socket.authorized = condition === 'authorized'
    socket.remoteAddress = socket.authorized ? '192.0.2.1' : '198.19.2.1'
    socket.emit('connect')
    if (condition === 'abort') {
      controller.abort()
      await assert.rejects(reply, { name: 'AbortError' })
    } else {
      if (condition === 'closed') socket.emit('close')
      else if (condition === 'offline') socket.emit('error', new Error('private details'))
      else socket.emit('secureConnect')
      assert.deepEqual(await reply, { reachable: socket.authorized, virtualAddress: !socket.authorized })
    }
    assert.equal(closed, 1)
  }
})

test('multiple visible tabs share just one reachability check, with no Chrome launch', async t => {
  let attempts = 0
  const host = createHost({}, { checkFeedConnection: () => { attempts++; return { reachable: true, virtualAddress: false } } })
  t.after(() => host.dispose())
  const checks = await Promise.all([host.handle('feed/connection'), host.handle('feed/connection')])
  assert.equal(checks.every(r => r.value.reachable), true)
  assert.equal((await host.handle('browser/status')).value.mode, 'stopped')
  assert.equal(attempts, 1)
})

test('exact routes reject a wrong media type, malformed envelopes and oversized bodies', async t => {
  const routes = []
  apply({ inject() {}, effect(register) { t.after(register()) }, connection: { fetch: { register: route => routes.push(route) } } })
  const route = routes.find(entry => entry.path.endsWith('/browser/status'))
  const url = 'http://localhost' + route.path
  const post = (body, contentType = 'application/json') => route.fetch(new Request(url, {
    method: 'POST', headers: { 'content-type': contentType }, body,
  }))
  assert.equal((await post('{}', 'text/plain')).status, 415)
  assert.equal((await post('wrong')).status, 400)
  assert.equal((await post('a'.repeat(8200))).status, 413)
  assert.equal((await post(JSON.stringify({ type: 'client-request', rpcId: 'fixture', method: 'different' }))).status, 400)
})
