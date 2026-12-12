import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { BrowserManager, dataDirectory, executableCandidates, findExecutable, waitForMinimized } from '../src/host/browser.js'
import { CdpConnection } from '../src/host/cdp.js'
import { MAX_CDP_FRAME_BYTES } from '../src/host/read-limits.js'

test('a new background target must finish minimizing before it can navigate', async () => {
  let checks = 0, changes = 0
  const connection = { async send(method, params) {
    if (method === 'Browser.setWindowBounds') {
      assert.deepEqual(params, { windowId: 51, bounds: { windowState: 'minimized' } })
      changes++
      return {}
    }
    assert.equal(method, 'Browser.getWindowForTarget')
    assert.equal(params.targetId, 'blank')
    return { windowId: 51, bounds: { windowState: ++checks === 3 ? 'minimized' : 'normal' } }
  } }
  await waitForMinimized(connection, 'blank', new AbortController().signal)
  assert.equal(changes, 1)
  assert.equal(checks, 3)
  await assert.rejects(waitForMinimized(connection, 'blank', undefined, 0), { code: 'browser-background-unavailable' })
  await assert.rejects(waitForMinimized(connection, 'blank', AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(changes, 1)
})

function transport(t, timeoutMs = 500) {
  const input = new PassThrough()
  const output = new PassThrough()
  const sent = []
  output.on('data', chunk => sent.push(JSON.parse(chunk.toString().slice(0, -1))))
  const connection = new CdpConnection(input, output, { timeoutMs })
  t.after(() => connection.close())
  return { input, sent, connection }
}

const frame = value => Buffer.from(JSON.stringify(value) + '\0')

test('pipe correlates out-of-order replies and split UTF-8 events to the right target', async t => {
  const { connection, input, sent } = transport(t)
  const events = []
  const off = connection.on('Page.test', event => events.push(event.value), 'one')
  const a = connection.send('First', {}, { sessionId: 'one' })
  const b = connection.send('Second')
  const packet = Buffer.concat([
    frame({ method: 'Page.test', sessionId: 'two', params: { value: 'wrong' } }),
    frame({ method: 'Page.test', sessionId: 'one', params: { value: '完成' } }),
    frame({ id: sent[1].id, result: 2 }), frame({ id: sent[0].id, result: 1 }),
  ])
  const split = packet.indexOf(Buffer.from('完')) + 1
  input.write(packet.subarray(0, split))
  input.write(packet.subarray(split))
  off()
  input.write(frame({ method: 'Page.test', sessionId: 'one', params: { value: 'late' } }))
  assert.deepEqual(events, ['完成'])
  assert.deepEqual(await Promise.all([a, b]), [1, 2])
})

test('pipe rejects cancelled, timed out and disconnected operations and ignores late replies', async t => {
  const { connection, input, sent } = transport(t, 30)
  const controller = new AbortController()
  const cancelled = connection.send('Cancelable', {}, { signal: controller.signal })
  controller.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  await assert.rejects(connection.send('Slow'), { code: 'timeout' })
  input.write(frame({ id: sent[1].id, result: {} }))
  const pending = connection.send('Pending')
  input.end()
  await assert.rejects(pending, { code: 'browser-disconnected' })
  await assert.rejects(connection.send('New'), { code: 'browser-disconnected' })
})

test('pipe reads a fragmented 49 MiB reply and remains usable for the next call', async t => {
  const { connection, input, sent } = transport(t, 5000)
  const pending = connection.send('Network.getResponseBody')
  input.write(Buffer.from('{"id":' + sent[0].id + ',"result":{"body":"'))
  const block = Buffer.alloc(1024 * 1024, 'a')
  for (let i = 0; i < 49; i++) input.write(block)
  input.write(Buffer.from('"}}\0'))
  assert.equal((await pending).body.length, 49 * block.length)
  const next = connection.send('Page.getFrameTree')
  input.write(frame({ id: sent[1].id, result: 'still connected' }))
  assert.equal(await next, 'still connected')
})

test('an unterminated frame over the byte cap closes the pipe and releases pending calls', async t => {
  const { connection, input } = transport(t)
  const pending = connection.send('Network.getResponseBody')
  const block = Buffer.alloc(1024 * 1024, 'a')
  for (let bytes = 0; bytes < MAX_CDP_FRAME_BYTES; bytes += block.length) input.write(block)
  assert.equal(connection.signal.aborted, false)
  input.write(Buffer.from('x'))
  await assert.rejects(pending, { code: 'browser-disconnected' })
  assert.ok(input.destroyed)
})

test('protocol errors omit upstream contents and an invalid frame closes the pipe', async t => {
  const { connection, input, sent } = transport(t)
  const call = connection.send('Page.navigate')
  input.write(frame({ id: sent[0].id, error: { message: 'private upstream text' } }))
  await assert.rejects(call, { code: 'cdp-error', message: '浏览器未能执行 Page.navigate。' })
  input.write(Buffer.from('broken\0'))
  assert.equal(connection.signal.aborted, true)
})

test('browser configuration uses an explicit executable and a profile-scoped data root', async () => {
  assert.equal(await findExecutable({ executablePath: process.execPath }), process.execPath)
  await assert.rejects(findExecutable({ executablePath: 'relative' }), { code: 'invalid-config' })
  await assert.rejects(findExecutable({ executablePath: join(process.execPath, 'absent') }), { code: 'browser-not-found' })
  assert.throws(() => dataDirectory({ dataDir: 'relative' }), { code: 'invalid-config' })
  const directory = join(process.cwd(), 'fixture')
  assert.equal(dataDirectory({}, { DSH_PROFILE_DIR: directory }), join(directory, 'data', 'dsh-douyin-moyu'))
  assert.equal(dataDirectory({ dataDir: directory }, { DSH_DOUYIN_DATA_DIR: 'ignored' }), directory)
  assert.ok(executableCandidates('win32', { LOCALAPPDATA: 'C:/Local' }).some(path => path.endsWith('msedge.exe')))
  assert.ok(executableCandidates('linux', { PATH: '/opt/bin' }).includes('/opt/bin/google-chrome'))
  assert.ok(executableCandidates('darwin', {}).some(path => path.endsWith('Google Chrome.app/Contents/MacOS/Google Chrome')))
})

test('mode changes await release of the old profile, queue cancellations do not launch, and disposal wins', async () => {
  const events = []
  const manager = new BrowserManager({}, async (_, mode) => {
    const controller = new AbortController()
    events.push('open ' + mode)
    return { mode, connection: { signal: controller.signal }, async close() {
      controller.abort()
      events.push('close ' + mode)
    } }
  })
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  const login = manager.run(async () => { entered.resolve(); await release.promise }, { mode: 'headed' })
  await entered.promise
  const cancelled = new AbortController()
  const skip = manager.run(() => assert.fail('cancelled job ran'), { signal: cancelled.signal })
  cancelled.abort()
  const background = manager.run(() => assert.equal(manager.mode, 'headless'), { mode: 'headless' })
  release.resolve()
  await login
  await assert.rejects(skip, { name: 'AbortError' })
  await background
  await manager.dispose()
  assert.deepEqual(events, ['open headed', 'close headed', 'open headless', 'close headless'])
  await assert.rejects(manager.run(() => {}), { code: 'browser-disconnected' })
})
