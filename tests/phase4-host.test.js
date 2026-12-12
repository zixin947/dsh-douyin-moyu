import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate as settle } from 'node:timers/promises'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { Config, createHost } from 'dsh-douyin-moyu'
import { runtimeConfig } from '../src/host/config.js'
import { BrowserManager } from '../src/host/browser.js'
import { authorizedInteraction, performInteraction, requireInteraction } from '../src/host/interaction.js'
import { ORIGIN, SiteChallenge, responseChallenge } from '../src/host/verification.js'
import { readPageData } from '../src/host/page-data.js'

test('native Config exposes independent interaction and publishing flags and preserves the static profile', () => {
  assert.deepEqual(Object.keys(Config.dict).filter(key => Config.dict[key].meta.volatile).sort(),
    ['allowInteractions', 'allowPublishing', 'companionDefault', 'directDouyin', 'executablePath'])
  assert.equal(Config[Symbol.for('schemastery')], true)
  const config = runtimeConfig(Config({ dataDir: tmpdir() }))
  assert.deepEqual({ ...config }, { dataDir: tmpdir(), executablePath: '', directDouyin: false, allowInteractions: false, allowPublishing: false, companionDefault: true })
  for (const bad of [{ executablePath: 'bin/chrome' }, { dataDir: './shared' }, { directDouyin: 'true' }, { allowInteractions: 'true' }, { companionDefault: 1 }]) {
    assert.ok(Config['~standard'].validate(bad).issues)
    assert.throws(() => runtimeConfig(bad), { code: 'invalid-config' })
  }
})

test('passive diagnostics use current settings without launching a browser or creating a profile', async t => {
  let enabled = false
  const dir = join(tmpdir(), 'moyu-uncreated-test-' + process.pid)
  const host = createHost({ dataDir: dir, allowInteractions: { get: () => enabled }, executablePath: process.execPath }, {
    browser: { mode: 'stopped', run() { assert.fail('passive diagnostics must not spawn') }, dispose() {} },
  })
  t.after(() => host.dispose())
  const status = () => host.handle('settings/status', {}).then(x => x.value)
  assert.equal((await status()).allowInteractions, false)
  enabled = true
  const value = await status()
  assert.equal(value.allowInteractions, true)
  assert.equal(value.profilePath, join(dir, 'chrome-profile'))
  assert.equal(value.profileExists, false)
  assert.equal(value.executable, process.execPath)
  assert.equal(value.verification, null)
})

test('read explicit site status fields, preserve a plain denial, and ignore words in videos and comments', async () => {
  assert.equal(responseChallenge({ status_msg: '请完成安全验证后再试' }), 'captcha')
  assert.equal(responseChallenge({ status_msg: '身份验证' }), 'login-verification')
  assert.equal(responseChallenge({ verify_required: true, verify_type: 'login' }), 'login-verification')
  assert.equal(responseChallenge({ comments: [{ text: '请完成安全验证后再试' }] }), null)
  assert.equal(responseChallenge({ message: '请登录' }), null)
  async function run(json, status, contentType) {
    const ee = new EventEmitter()
    const id = 'fixture'
    const url = ORIGIN + '/video/81'
    const page = {
      signal: new AbortController().signal, async evaluate() { return null },
      on(name, fn) { ee.on(name, fn); return () => ee.off(name, fn) },
      async send(method) { return method === 'Network.enable' ? {} : { body: JSON.stringify(json) } },
      async navigate() {
        ee.emit('Network.responseReceived', { type: 'XHR', requestId: id, response: { url: ORIGIN + '/expected', status, mimeType: contentType } })
        ee.emit('Network.loadingFinished', { requestId: id, encodedDataLength: 85 })
      },
    }
    try { return await readPageData(page, { url, matches: u => u.pathname === '/expected', select: v => v }) }
    finally { assert.deepEqual(ee.eventNames(), []) }
  }
  await assert.rejects(run({ status_code: 1, status_msg: 'captcha required' }, 403, 'application/json'), error =>
    error instanceof SiteChallenge && error.kind === 'captcha' && error.pageUrl === ORIGIN + '/video/81')
  await assert.rejects(run({ code: 403 }, 403, 'application/json'), { code: 'site-denied' })
  await assert.rejects(run({}, 429, 'text/html'), { code: 'site-rate-limited' })
})

async function isolatedConfig(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'moyu-verification-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  return { dataDir }
}

function processFixture() {
  const events = []
  const launched = []
  async function launch(config, mode) {
    const ctl = new AbortController()
    const page = { targetId: 'test', signal: ctl.signal, challenge: null,
      evaluate() { return { official: true, ready: true, gate: this.challenge } }, navigate(url) { events.push(['navigate', url]) } }
    const process = { mode, page, executable: config.executablePath, disconnect: () => ctl.abort(),
      connection: { signal: ctl.signal, send(method) { events.push([method]) } },
      primaryPage: () => page, withPage: fn => fn(page),
      close() { events.push(['exit', mode]); ctl.abort() } }
    launched.push(process)
    events.push(['launch', mode])
    return process
  }
  return { events, launched, launch }
}

test('verification stops queued site reads, keeps the manual target until clear and closes it before restarting reads', async t => {
  const fixture = processFixture()
  const browser = new BrowserManager({}, fixture.launch)
  let challenge = true, reads = 0, lastReadPage
  const host = createHost(await isolatedConfig(t), { browser, readers: { getFeed(page) {
    reads++
    lastReadPage = page
    if (challenge) throw new SiteChallenge('captcha', ORIGIN + '/?recommend=1', { source: 'title', match: '安全验证' })
    return { items: [] }
  } } })
  t.after(() => host.dispose())
  const [first, queued] = await Promise.all([host.handle('feed/list'), host.handle('feed/list')])
  assert.equal(reads, 1)
  assert.deepEqual(queued.error, first.error)
  const { id, kind, opened } = first.error.details
  assert.equal(kind, 'captcha'); assert.equal(opened, false)
  assert.equal(first.error.code, 'moyu/verification-required')
  assert.equal((await host.handle('browser/verify', { id: 'stale' })).error.code, 'moyu/verification-changed')
  assert.equal((await host.handle('browser/verify/finish', { id })).error.code, 'moyu/verification-not-open')
  assert.equal((await host.handle('browser/verify', { id, url: 'https://elsewhere.invalid' })).error.code, 'moyu/invalid-input')
  assert.equal((await host.handle('browser/verify', { id })).value.opened, true)
  await host.handle('browser/verify', { id })
  assert.deepEqual(fixture.events.filter(v => v[0] === 'navigate'), [['navigate', ORIGIN + '/?recommend=1']])
  assert.equal(fixture.events.filter(v => v[0] === 'Target.activateTarget').length, 2)
  const manual = fixture.launched.at(-1)
  manual.page.challenge = { kind: 'captcha', reason: { source: 'element', match: '#captcha_container' } }
  const blocked = await host.handle('browser/verify/finish', { id })
  assert.equal(blocked.error.code, 'moyu/verification-required')
  assert.deepEqual(blocked.error.details.reason, manual.page.challenge.reason)
  assert.equal((await host.handle('browser/background')).error.code, 'moyu/verification-required')
  assert.equal(browser.mode, 'headed')
  challenge = false
  fixture.launched.at(-1).page.challenge = null
  const held = host.handle('sidebar/updates', { sessionId: 'current', verificationVersion: blocked.error.details.version })
  const finished = (await host.handle('browser/verify/finish', { id })).value
  assert.equal(finished.mode, 'stopped')
  assert.equal(manual.page.signal.aborted, true)
  assert.deepEqual((await held).value, { push: null, verification: null, verificationVersion: finished.verificationVersion })
  assert.equal(reads, 1)
  assert.deepEqual((await host.handle('feed/list')).value, { items: [] })
  assert.notEqual(lastReadPage, manual.page)
  const backgroundPage = lastReadPage
  await host.handle('feed/list')
  assert.equal(lastReadPage, backgroundPage)
  assert.deepEqual(fixture.events.filter(e => e[0] === 'launch' || e[0] === 'exit'),
    [['launch','headless'], ['exit','headless'], ['launch','headed'], ['exit','headed'], ['launch','headless']])
  assert.equal(new SiteChallenge('captcha', ORIGIN + '/aweme/v1/?token=private').pageUrl, null)
  assert.equal(new SiteChallenge('captcha', 'https://www.douyin.com.evil.invalid/video/81').pageUrl, null)
})

test('transport loss reaps idle processes and concurrent reads share one replacement', async t => {
  const f = processFixture(), config = { executablePath: '/first' }
  const m = new BrowserManager(config, f.launch)
  t.after(() => m.dispose())
  const first = await m.run(proc => proc)
  first.disconnect()
  await settle()
  assert.deepEqual(f.events, [['launch', 'headless'], ['exit', 'headless']])
  assert.equal(m.mode, 'stopped')
  assert.ok(Date.parse(m.diagnostics.lastDisconnect))
  const peers = await Promise.all(Array.from({ length: 6 }, () => m.run(proc => proc)))
  assert.equal(new Set(peers).size, 1)
  assert.equal(f.launched.length, 2)
  config.executablePath = '/second'
  assert.equal((await m.run(proc => proc)).executable, '/second')
  assert.equal(m.diagnostics.activeExecutable, '/second')
  await Promise.all([m.dispose(), m.dispose()])
  assert.equal(f.events.filter(e => e[0] === 'exit').length, 3)
})

test('only an opted-in read retries once after a real connection loss; operations stop at unload', async () => {
  const f = processFixture(), m = new BrowserManager({}, f.launch)
  try {
    let attempts = 0
    const output = await m.run((proc, signal) => {
      if (++attempts === 1) { proc.disconnect(); signal.throwIfAborted() }
      return 42
    }, { retryOnDisconnect: true })
    assert.equal(output, 42)
    let writes = 0
    await assert.rejects(m.run((proc, signal) => { writes++; proc.disconnect(); signal.throwIfAborted() }), { code: 'browser-disconnected' })
    assert.equal(writes, 1)
    let chained = 0
    await assert.rejects(m.run((proc, signal) => { chained++; proc.disconnect(); signal.throwIfAborted() }, { retryOnDisconnect: true }),
      { code: 'browser-disconnected' })
    assert.equal(chained, 2)
    let other = 0
    await assert.rejects(m.run(() => { other++; throw Error('site refused') }, { retryOnDisconnect: true }), /site refused/)
    assert.equal(other, 1)
    const entered = Promise.withResolvers()
    const running = m.run((_, s) => new Promise((resolve, reject) => {
      s.addEventListener('abort', () => reject(s.reason), { once: true }); entered.resolve()
    }), { retryOnDisconnect: true })
    await entered.promise
    const queued = m.run(() => assert.fail('ran after unload'), { retryOnDisconnect: true })
    const end = m.dispose()
    await Promise.all([assert.rejects(running), assert.rejects(queued), end])
    assert.equal(f.events.filter(e => e[0] === 'exit').length, f.launched.length)
  } finally { await m.dispose() }
})

test('revoking the live interaction setting while DSH awaits approval prevents the account write', async () => {
  const config = { allowInteractions: true }, approval = Promise.withResolvers()
  const pending = authorizedInteraction({ action: 'like', awemeId: '81' }, { agent: {}, signal: new AbortController().signal },
    config, { request: () => approval.promise }, () => assert.fail('write after revocation'))
  config.allowInteractions = false
  approval.resolve('allowed-once')
  await assert.rejects(pending, { code: 'interaction-disabled' })
})

test('an abandoned operation releases the serial queue on disconnect; a queued cancellation returns immediately', async () => {
  const f = processFixture(), m = new BrowserManager({}, f.launch)
  const entered = Promise.withResolvers()
  const cancel = new AbortController()
  try {
    const abandoned = m.run(proc => { entered.resolve(proc); return new Promise(() => {}) })
    const proc = await entered.promise
    const queued = m.run(() => assert.fail('cancelled callback'), { signal: cancel.signal })
    cancel.abort()
    await assert.rejects(queued, { name: 'AbortError' })
    proc.disconnect()
    await assert.rejects(abandoned, { code: 'browser-disconnected' })
    assert.notEqual(await m.run(current => current), proc)
  } finally { await m.dispose() }
})

test('revocation between the visible control check and committing an interaction prevents the click', async () => {
  const config = { allowInteractions: true }
  let commits = 0
  const page = {
    async navigate() {},
    async evaluate(expression) {
      if (expression.includes('function visibleChallenge')) { config.allowInteractions = false; return null }
      if (expression.endsWith(',true)')) commits++
      return 'off'
    },
  }
  await assert.rejects(performInteraction(page, { action: 'like', awemeId: '81' }, new AbortController().signal,
    () => requireInteraction(config)), { code: 'interaction-disabled' })
  assert.equal(commits, 0)
})

test('a closed manual window cannot be confirmed or implicitly replaced by a fresh process', async t => {
  const fixture = processFixture(), browser = new BrowserManager({}, fixture.launch)
  const host = createHost(await isolatedConfig(t), { browser, readers: { getFeed() {
    throw new SiteChallenge('captcha', ORIGIN + '/?recommend=1', { source: 'title', match: '安全验证' })
  } } })
  t.after(() => host.dispose())
  const { id } = (await host.handle('feed/list')).error.details
  await host.handle('browser/verify', { id })
  const window = fixture.launched.at(-1)
  window.disconnect()
  const lost = await host.handle('browser/verify/finish', { id })
  assert.equal(lost.error.code, 'moyu/verification-window-closed')
  assert.equal(lost.error.details.opened, false)
  assert.equal(lost.error.details.id, id)
  assert.equal(fixture.launched.length, 2)
  assert.equal((await host.handle('feed/list')).error.code, 'moyu/verification-required')
  const reopened = await host.handle('browser/verify', { id })
  assert.equal(reopened.value.opened, true)
  assert.deepEqual(fixture.launched.map(r => r.mode), ['headless', 'headed', 'headed'])
})

test('checking a foreign or unready document keeps the pending gate and permits a fresh manual open', async t => {
  const fixture = processFixture(), browser = new BrowserManager({}, fixture.launch)
  const host = createHost(await isolatedConfig(t), { browser, readers: { getFeed() { throw new SiteChallenge('captcha', ORIGIN + '/?recommend=1') } } })
  t.after(() => host.dispose())
  const { id } = (await host.handle('feed/list')).error.details
  await host.handle('browser/verify', { id })
  const page = fixture.launched.at(-1).page
  page.evaluate = () => ({ official: false, ready: true, gate: null })
  const untrusted = await host.handle('browser/verify/finish', { id })
  assert.equal(untrusted.error.code, 'moyu/verification-page-unavailable')
  assert.equal(untrusted.error.details.opened, false)
  assert.equal((await host.handle('settings/status')).value.verification.id, id)
  assert.equal((await host.handle('browser/verify', { id })).value.opened, true)
  page.evaluate = () => ({ official: true, ready: false, gate: null })
  assert.equal((await host.handle('browser/verify/finish', { id })).error.code, 'moyu/verification-page-unavailable')
  assert.equal(fixture.launched.length, 2)
})

test('a brief clear frame while the verification document is changing does not finish an active challenge', async t => {
  const fixture = processFixture(), browser = new BrowserManager({}, fixture.launch)
  const host = createHost(await isolatedConfig(t), { browser, readers: { getFeed() { throw new SiteChallenge('captcha', ORIGIN + '/?recommend=1') } } })
  t.after(() => host.dispose())
  const id = (await host.handle('feed/list')).error.details.id
  await host.handle('browser/verify', { id })
  let samples = 0
  fixture.launched.at(-1).page.evaluate = () => ({ official: true, ready: true, gate: samples++ === 0 ? null :
    { kind: 'captcha', reason: { source: 'url', match: '/verifycenter/' } } })
  const result = await host.handle('browser/verify/finish', { id })
  assert.equal(result.error.code, 'moyu/verification-required')
  assert.deepEqual(result.error.details.reason, { source: 'url', match: '/verifycenter/' })
  assert.equal(browser.mode, 'headed')
})
