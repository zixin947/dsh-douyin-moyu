import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { createLibrary } from '../src/host/library.js'
import { parseFeed } from '../src/host/douyin.js'
import { MediaProxy } from '../src/host/proxy.js'
import { WatchHistory } from '../src/host/history.js'
import { SidebarPush } from '../src/host/sidebar.js'
import { frameTimes } from '../src/host/frames.js'
import { BrowserManager } from '../src/host/browser.js'
import { Verification, SiteChallenge, ORIGIN } from '../src/host/verification.js'

const signal = new AbortController().signal
const mediaUrl = 'https://first.douyinvod.com/video.mp4'
const mirror = 'https://second.douyinvod.com/identical.mp4'
const clip = { id: '51', awemeId: '51', title: '潮水', desc: '潮水', author: { nickname: '海' }, videoUrl: mediaUrl }
const video = { aweme_id: '51', video: { play_addr: { url_list: [mediaUrl, 'https://unrelated.invalid/file', mirror] },
  bit_rate: [{ play_addr: { url_list: ['https://third.douyinvod.com/other.mp4'] } }] } }

test('expired and evicted tickets refresh only observed IDs once, even if one subscriber cancels', async t => {
  let now = 0, reads = 0
  const media = new MediaProxy({ now: () => now })
  const waiting = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const library = createLibrary({ media, history: { dispose() {} }, withPage: (s, action) => action({}, s),
    readers: { getFeed: () => ({ items: [clip] }), async videoDetail(_, id, active) {
      reads++
      entered.resolve()
      await waiting.promise
      active.throwIfAborted()
      return { ...clip, videoUrl: mediaUrl + '?rev=' + reads }
    } } })
  t.after(async () => { await library.dispose(); await media.dispose() })
  await library.feed(1, signal)
  const original = await library.mediaAddress('51', signal)
  now = original.expiresAt
  const cancel = new AbortController()
  const first = library.mediaAddress('51', cancel.signal)
  const second = library.mediaAddress('51', signal)
  await entered.promise
  cancel.abort()
  await assert.rejects(first, { name: 'AbortError' })
  waiting.resolve()
  const next = await second
  assert.notEqual(next.url, original.url)
  assert.equal((await library.mediaAddress('51', signal)).url, next.url)
  assert.equal(reads, 1)
  media.remember(Array.from({ length: 128 }, (_, i) => ({ id: String(i + 100), videoUrl: mediaUrl })))
  assert.notEqual((await library.mediaAddress('51', signal)).url, next.url)
  assert.equal(reads, 2)
  await assert.rejects(library.mediaAddress('9999', signal, true), { code: 'media-unavailable' })
  assert.equal(reads, 2)
})

test('the relay retries a single trusted same-representation mirror before sending any bytes', async t => {
  const [row] = parseFeed({ aweme_list: [video] })
  assert.deepEqual(row.alternates, [mirror])
  for (const kind of ['disconnect', 'upstream']) {
    const calls = []
    const media = new MediaProxy({ fetchMedia: async (url, options) => {
      calls.push([url, options.headers.range])
      if (url === mediaUrl) {
        if (kind === 'disconnect') throw Object.assign(new Error('private'), { code: 'ECONNRESET' })
        return new Response(null, { status: 502 })
      }
      return new Response('OK', { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-1/10' } })
    } })
    t.after(() => media.dispose())
    media.remember([row])
    const { url } = await media.address(row.id)
    const read = async () => (await fetch(url, { headers: { range: 'bytes=0-1' } })).text()
    assert.equal(await read(), 'OK')
    assert.equal(await read(), 'OK')
    assert.deepEqual(calls, [[mediaUrl, 'bytes=0-1'], [mirror, 'bytes=0-1'], [mirror, 'bytes=0-1']])
  }
})

test('a refusal, invalid Content-Range or invalid redirect does not initiate failover or leak a URL', async t => {
  let calls = 0, response
  const media = new MediaProxy({ fetchMedia: async () => { calls++; return response } })
  t.after(() => media.dispose())
  media.remember([{ ...clip, alternates: [mirror] }])
  const { url } = await media.address(clip.id)
  const status = () => media.playbackStatus(clip.id, new URL(url).pathname.split('/').pop())
  for (const code of [403, 416, 429]) {
    response = new Response(null, { status: code })
    assert.equal((await fetch(url)).status, code)
  }
  response = new Response('x', { status: 206, headers: { 'content-type': 'video/mp4' } })
  assert.equal((await fetch(url)).status, 502)
  assert.equal(status().reason, 'media-range')
  response = new Response(null, { status: 302, headers: { location: 'https://unrelated.invalid/path?private=1' } })
  assert.equal((await fetch(url)).status, 502)
  assert.equal(status().reason, 'media-redirect')
  assert.doesNotMatch(JSON.stringify(status()), /private|https/)
  assert.equal(calls, 5)
})

test('an existing database gains resume progress and late or cross-session checkpoints cannot replace it', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-progress-'))
  const db = new DatabaseSync(join(dir, 'watch-history.sqlite'))
  db.exec('CREATE TABLE views(session TEXT,viewId TEXT,awemeId TEXT,title TEXT,author TEXT,watchedAt INTEGER,inspectedAt INTEGER,review TEXT,PRIMARY KEY(session,viewId))')
  const view = randomUUID()
  db.prepare('INSERT INTO views VALUES (?,?,?,?,?,?,?,?)').run('a', view, '51', 'old', 'writer', 12, null, 'original')
  db.close()
  const history = new WatchHistory(dir)
  t.after(async () => { await history.dispose(); await rm(dir, { recursive: true, force: true }) })
  assert.equal((await history.resume('a', view)).positionMs, 0)
  await history.record('a', view, clip, 'watch', 18000, 3)
  await history.record('a', view, clip, 'watch', 2300, 4)
  await history.record('a', view, clip, 'watch', 14000, 2)
  await history.record('a', view, clip, 'inspect')
  const page = await history.query('a')
  assert.equal(page.totals.watches, 1)
  assert.equal(page.items[0].review, 'original')
  assert.deepEqual(await history.resume('a', view), { awemeId: '51', positionMs: 2300 })
  await assert.rejects(history.resume('b', view), { code: 'view-not-found' })
  await assert.rejects(history.record('a', view, clip, 'watch', -1, 1), { code: 'invalid-input' })
})

test('ordered recommendations survive an unmounted sidebar and remain session-local until acknowledged', async () => {
  const pushes = new SidebarPush()
  const a = pushes.publish('a', clip, 'first')
  const b = pushes.publish('a', { ...clip, awemeId: '52' }, 'second')
  const other = pushes.publish('b', clip)
  assert.equal(pushes.publish('a', clip).pushId, a.pushId)
  assert.equal((await pushes.wait('a', null, signal)).push.id, a.pushId)
  assert.equal((await pushes.wait('a', a.pushId, signal)).push.id, b.pushId)
  pushes.acknowledge('a', other.pushId)
  assert.equal(pushes.list('b').length, 1)
  assert.equal(pushes.acknowledge('a', a.pushId).queue[0].id, b.pushId)
  assert.equal((await pushes.wait('a', null, signal)).push.id, b.pushId)
  for (let i = 60; i < 100; i++) pushes.publish('a', { ...clip, awemeId: String(i) })
  assert.equal(pushes.list('a').length, 30)
  pushes.dispose()
})

test('segment sampling centers on the requested position and keeps the beginning and end in bounds', () => {
  assert.deepEqual(frameTimes(60, 3, 20000), [18.5, 20, 21.5])
  assert.deepEqual(frameTimes(60, 3, 0), [0, 1.5, 3])
  assert.deepEqual(frameTimes(60, 1, 34000), [34])
  assert.ok(frameTimes(60, 3, 60000).every(v => v >= 56 && v < 60))
  assert.deepEqual(frameTimes(60, 3), [10, 30, 50])
})

test('failure to close a verified window preserves the manual prompt and permits a clean retry', async t => {
  let canClose = false
  const manager = new BrowserManager({}, async (_, mode) => {
    const ctrl = new AbortController()
    const page = { signal: ctrl.signal, navigate() {}, async evaluate() { return { official: true, ready: true } } }
    return { mode, connection: { signal: ctrl.signal, send() {} }, primaryPage: () => page,
      async finishManual() { if (!canClose) throw new Error('close timeout'); return false },
      close: () => ctrl.abort() }
  })
  const verification = new Verification()
  t.after(async () => { verification.dispose(); await manager.dispose() })
  assert.throws(() => verification.capture(new SiteChallenge('captcha', ORIGIN + '/?recommend=1')))
  const id = verification.status.id
  await verification.open(manager, id, signal)
  await assert.rejects(verification.finish(manager, id, signal), { code: 'browser-busy' })
  assert.equal(verification.status.windowIssue, 'close-failed')
  assert.equal(manager.diagnostics.lastCleanupIssue, 'manual-close')
  canClose = true
  await verification.finish(manager, id, signal)
  assert.equal(verification.status, null)
  assert.equal(manager.mode, 'stopped')
})
