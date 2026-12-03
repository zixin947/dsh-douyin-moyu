import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import tls from 'node:tls'
import { promisify } from 'node:util'
import { BrowserManager } from '../src/host/browser.js'
import { pollPage } from '../src/host/page-data.js'
import { MediaProxy } from '../src/host/proxy.js'

async function listen(server, t) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    return closed
  })
  return '127.0.0.1:' + server.address().port
}

test('headed and headless Chrome play a loopback ticket backed by direct, certificate-checked HTTPS', {
  skip: process.env.MOYU_TEST_CHROME !== '1' || typeof tls.setDefaultCACertificates !== 'function', timeout: 40_000,
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-direct-media-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const key = join(dir, 'localhost.key'), cert = join(dir, 'localhost.crt')
  try {
    await promisify(execFile)('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', key, '-out', cert, '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'])
  } catch (error) {
    if (error.code === 'ENOENT') { t.skip('OpenSSL CLI unavailable'); return }
    throw error
  }
  const pem = await readFile(cert, 'utf8')
  const trust = tls.getCACertificates('default')
  tls.setDefaultCACertificates([...trust, pem])
  t.after(() => tls.setDefaultCACertificates(trust))
  const bytes = await readFile(new URL('./fixtures/portrait.webm', import.meta.url))
  const upstreamRanges = []
  const origin = https.createServer({ key: await readFile(key), cert: pem }, (req, res) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const start = Number(range?.[1] ?? 0), end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1)
    if (start > end) { res.writeHead(416, { 'content-range': 'bytes */' + bytes.length }); return res.end() }
    if (range) upstreamRanges.push(req.headers.range)
    const part = bytes.subarray(start, end + 1)
    res.writeHead(range ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': part.length,
      ...(range && { 'content-range': 'bytes ' + start + '-' + end + '/' + bytes.length }) })
    res.end(part)
  })
  const originUrl = 'https://' + await listen(origin, t) + '/sample.webm'
  let proxyHits = 0
  const trap = http.createServer((_req, res) => { proxyHits++; res.writeHead(403); res.end() })
  trap.on('connect', (_req, socket) => { proxyHits++; socket.destroy() })
  const trapUrl = 'http://' + await listen(trap, t)
  const restore = http.setGlobalProxyFromEnv?.({ HTTP_PROXY: trapUrl, HTTPS_PROXY: trapUrl, NO_PROXY: 'unused.invalid' })
  if (restore) t.after(restore)

  const relay = new MediaProxy()
  const manager = new BrowserManager({ dataDir: dir })
  const source = 'https://fixture.douyinvod.com/sample.webm'
  const transport = relay.fetchMedia
  // Substitute only the origin. Use the production TLS agent, streaming code
  // and loopback ticket all the way through native Chromium playback.
  relay.fetchMedia = (url, init) => { assert.equal(url, source); return transport(originUrl, init) }
  try {
    relay.remember([{ id: '27', videoUrl: source }])
    const { url } = await relay.address('27')
    const response = await new Promise((resolve, reject) => {
      http.get(url, { agent: new http.Agent({ proxyEnv: {} }), headers: { range: 'bytes=0-15' },
        signal: AbortSignal.timeout(3000) }, resolve).on('error', reject)
    })
    assert.equal(response.statusCode, 206)
    assert.equal(response.headers['content-range'], 'bytes 0-15/' + bytes.length)
    assert.deepEqual(await buffer(response), bytes.subarray(0, 16))
    const pageUrl = await relay.framePage('27')
    for (const mode of ['headed', 'headless']) {
      await manager.run(async (running, signal) => {
        assert.ok(running.child.spawnargs.includes('--no-proxy-server'))
        const page = await running.primaryPage(signal)
        await page.navigate(pageUrl, signal)
        assert.ok(await pollPage(page, "document.querySelector('video')?.readyState >= 2", signal, 6000))
        await page.evaluate("document.querySelector('video').play().then(()=>true)", signal)
        assert.ok(await pollPage(page, "document.querySelector('video').currentTime > 0.05 && document.querySelector('video').videoWidth > 0", signal))
      }, { mode, signal: AbortSignal.timeout(12_000) })
    }
    assert.ok(upstreamRanges.includes('bytes=0-'))
    assert.equal(proxyHits, 0)
  } finally {
    await Promise.all([manager.dispose(), relay.dispose()])
  }
})
