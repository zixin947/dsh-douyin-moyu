import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, connect } from 'node:net'
import { once } from 'node:events'
import { request } from 'node:http'
import { allowedHost, DouyinDirect } from '../src/host/direct.js'
import { OpenCli } from '../src/host/open-cli.js'
import { createHost } from '../src/host/index.js'

const signal = new AbortController().signal
const host = 'www.douyin.com'
const link = { localAddress: '192.168.1.20', servers: ['192.168.1.1'] }
const fixture = { platform: 'darwin', discover: async () => link,
  resolve: async () => [{ address: '113.105.155.199', ttl: 30 }] }
const chosen = options => new Promise((resolve, reject) => options.lookup(host, {}, (err, ip) => err ? reject(err) : resolve(ip)))

test('direct access is opt-in, Mac-only, and skips DNS and listeners when off', async () => {
  for (const [platform, directDouyin] of [['linux', true], ['win32', true], ['darwin', false]]) {
    const route = new DouyinDirect({ directDouyin }, { platform, discover: () => assert.fail() })
    assert.equal(await route.endpoint(), null)
    assert.deepEqual(await route.options(host, signal), {})
    await route.dispose()
  }
})

test('opted-in requests pin verified public answers and coalesce lookups only within one interface', async t => {
  let lookups = 0
  const route = new DouyinDirect({ directDouyin: true }, { ...fixture, resolve(name, iface) {
    assert.equal(name, host)
    assert.equal(iface, link)
    lookups++
    return ['198.18.0.3', '127.0.0.1', '113.105.155.199', '113.105.155.49'].map(address => ({ address, ttl: 120 }))
  } })
  t.after(() => route.dispose())
  const opts = await Promise.all([route.options(host, signal), route.options(host, signal)])
  assert.equal(lookups, 1)
  assert.equal(opts[0].localAddress, link.localAddress)
  assert.equal(opts[0].family, 4)
  assert.equal(opts[0].autoSelectFamily, false)
  assert.deepEqual(await Promise.all(opts.map(chosen)), ['113.105.155.199', '113.105.155.49'])
  assert.equal(await chosen(await route.options(host, signal)), '113.105.155.199')
  assert.equal(lookups, 1)
  await assert.rejects(route.options(host, AbortSignal.abort()), { name: 'AbortError' })
})

test('non-public answers, arbitrary hosts, address literals and invalid DNS labels are never dialed', async t => {
  const route = new DouyinDirect({ directDouyin: true }, { ...fixture, resolve: () =>
    ['10.1.0.1', '192.168.1.1', '172.16.2.3', '127.0.0.1', '0.0.0.0', '169.254.169.254', '198.19.2.1',
      '224.0.0.1', '100.64.0.1', '192.0.2.33', '::1'].map(address => ({ address, ttl: 3 })) })
  t.after(() => route.dispose())
  for (const name of ['example.com', 'evildouyin.com', 'www.douyin.com.invalid', '127.0.0.1', 'x@@douyin.com',
    'evil..douyin.com', '-a.douyin.com', 'x.douyin.com/evil', 'a'.repeat(64) + '.douyin.com']) {
    assert.equal(allowedHost(name), false)
    await assert.rejects(route.options(name, signal), { code: 'direct-unavailable' })
  }
  assert.equal(allowedHost('v1.douyinvod.com'), true)
  await assert.rejects(route.options(host, signal), { code: 'direct-unavailable' })
})

function tunnel(endpoint, target, authority = target) {
  return new Promise((resolve, reject) => {
    const req = request(endpoint, { method: 'CONNECT', path: target, headers: { host: authority },
      signal: AbortSignal.timeout(3000), agent: false })
    req.on('connect', (response, socket) => resolve({ status: response.statusCode, socket }))
    req.on('error', reject)
    req.end()
  })
}

test('dedicated browser relay checks CONNECT destination, preserves bytes, and closes open tunnels', async t => {
  const echo = createServer(socket => socket.pipe(socket))
  echo.listen(0, '127.0.0.1')
  await once(echo, 'listening')
  t.after(() => echo.close())
  const config = { directDouyin: true }
  let dials = 0
  const route = new DouyinDirect(config, { ...fixture, dial(options) {
    dials++
    assert.equal(options.host, host)
    assert.equal(options.port, 443)
    assert.equal(options.localAddress, link.localAddress)
    return connect(echo.address().port, '127.0.0.1')
  } })
  t.after(() => route.dispose())
  const endpoint = await route.endpoint()
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(endpoint, await route.endpoint())
  assert.equal((await fetch(endpoint)).status, 403)
  for (const target of ['wrong.invalid:443', '192.168.1.1:443', host + ':80', host + ':444']) {
    const denied = await tunnel(endpoint, target)
    assert.equal(denied.status, 403)
    denied.socket.destroy()
  }
  const mismatch = await tunnel(endpoint, host + ':443', 'other.invalid:443')
  assert.equal(mismatch.status, 403)
  mismatch.socket.destroy()
  assert.equal(dials, 0)
  const { status, socket } = await tunnel(endpoint, host + ':443')
  assert.equal(status, 200)
  const received = once(socket, 'data')
  const sample = Buffer.from([1, 2, 3, 0, 255])
  socket.write(sample)
  assert.deepEqual((await received)[0], sample)
  assert.equal(dials, 1)
  const closed = once(socket, 'close')
  await route.dispose()
  await closed
  assert.equal(socket.destroyed, true)
})

test('a retired CLI command can read the website first page once, while permission errors never trigger a website request', async t => {
  let calls = 0
  const missing = { stdout: JSON.stringify({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'unknown command "comment"' } }) }
  const browser = { run: fn => fn({ withPage: cb => cb({}) }, signal), dispose() {} }
  const cli = new OpenCli(async () => missing)
  const readers = { websiteComments: async (_, id) => {
    assert.equal(id, '81')
    calls++
    return { items: [{ id: '1', text: '热评' }, { id: '2', text: '热评 2' }], source: 'website' }
  } }
  const app = createHost({}, { browser, cli, readers })
  t.after(() => app.dispose())
  const payload = { awemeId: '81' }
  const [drawer, fly] = await Promise.all([app.handle('comments/list', { ...payload, limit: 1 }), app.handle('danmaku/list', payload)])
  assert.equal(drawer.value.source, 'website')
  assert.equal(drawer.value.items.length, 1)
  assert.equal(fly.value.items.length, 2)
  assert.equal((await app.handle('comments/list', { ...payload, parentId: '1' })).ok, false)
  const blocked = createHost({}, { browser, readers, cli: new OpenCli(async () => ({
    stdout: JSON.stringify({ ok: false, error: { code: 'AUTH_SCOPE_REQUIRED' } }),
  })) })
  t.after(() => blocked.dispose())
  assert.equal((await blocked.handle('comments/list', payload)).error.code, 'moyu/cli-scope-required')
  assert.equal(calls, 1)
})
