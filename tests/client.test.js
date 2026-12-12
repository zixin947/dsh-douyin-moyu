import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setImmediate as settle } from 'node:timers/promises'
import { createRequire } from 'node:module'

const manifest = createRequire(import.meta.url)('dsh-douyin-moyu/package.json')
const chunks = new Map()
const entry = new URL(import.meta.resolve('dsh-douyin-moyu/client'))
const window = { __ModuleLoader__: { load: registration => chunks.set(registration.chunk || 'entry', registration) } }
for (const file of ['index.js', 'client.model.js', 'client.player.js', 'client.ui.js', 'client.settings.js', 'client.library.js', 'client.actions.js']) {
  const source = await readFile(new URL(file, entry), 'utf8')
  new Function('window', 'document', source)(window, { documentElement: { lang: 'zh' } })
}
const model = chunks.get('client.model.js').factory()
const clip = id => ({ awemeId: id, desc: '片段 ' + id, watchUrl: 'https://www.douyin.com/video/' + id })
const ticket = id => ({ url: 'http://127.0.0.1:32156/media/' + id.padStart(32, 'a'), expiresAt: Date.now() + 60000 })
const signedIn = { status: 'authenticated', loggedIn: true }
const decision = (policy, activity, visible = true, hidden = false) => model.playback(policy, activity, visible, hidden)

test('the manifest and lazy classic bundles register one discoverable tab, local copy and a disposable shortcut', async () => {
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.ok(manifest.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-session'))
  const types = new Map(), seats = new Map(), dictionaries = new Map(), commands = new Map()
  const effects = []
  const register = (map, key, value) => { map.set(key, value); return () => map.delete(key) }
  const ctx = {
    configForms: { get: id => { assert.equal(id, manifest.name); return {} } },
    inject(keys, fn) { assert.deepEqual(keys, ['configForms']); fn(this) },
    effect(fn) { effects.push(fn()) },
    connection: { rpc: { call: () => assert.fail('tab registration should not start the browser') } },
    sidebarRightTabs: { register: def => register(types, def.kind, def) },
    locale: { bind: ns => key => dictionaries.get(ns).zh[key], register: (ns, dict) => register(dictionaries, ns, dict) },
    slots: { inject: (_, mount) => mount(), register: (def, component) => register(seats, def.name, { def, component }) },
    shortcuts: { catalog: {}, register: row => register(commands, row.id, row) },
  }
  const require = spec => { assert.equal(spec, 'react'); return {} }
  require.async = async spec => chunks.get(spec.slice(2)).factory(require)
  const plugin = chunks.get('entry').factory(require)
  await plugin.apply(ctx)
  const type = types.get('douyin-moyu')
  assert.equal(type.title(), '抖音')
  assert.equal(seats.get('plugins.row.config').def.key, manifest.name + '#' + manifest.name)
  assert.equal(seats.get('settings.plugins.tab').def.label(), '抖音摸鱼')
  assert.equal(typeof type.guide[0].icon, 'function')
  assert.equal(type.keepMounted, true)
  assert.equal(seats.get('sidebar.right.pane.tab').def.key, type.id)
  assert.equal(seats.get('sidebar.right.pane.tab.title').def.key, type.id)
  assert.equal(commands.get('douyin-moyu.privacy').resolve().status, 'pass')
  for (const stop of effects.reverse()) stop()
  assert.deepEqual([types.size, seats.size, dictionaries.size, commands.size], [0, 0, 0, 0])
})

test('companion follows current activity, pauses on approvals and questions, and leaves unknown sessions quiet', () => {
  const p = model.initialPolicy
  for (const kind of ['approval', 'question']) assert.equal(model.activityOf({ running: true, pendingInteraction: { kind } }), 'waiting')
  assert.equal(model.activityOf({ running: false }), 'idle')
  assert.equal(model.activityOf({ running: true }), 'running')
  assert.equal(model.activityOf(undefined), 'unknown')
  for (const phase of ['waiting', 'idle', 'unknown']) assert.equal(decision(p, phase).play, false)
  assert.deepEqual(decision(p, 'running'), { play: true, muted: true })
})

test('manual pause survives task changes, tab hiding and the privacy toggle; manual play lasts for this activity', () => {
  let p = model.transition(model.initialPolicy, 'mute')
  assert.equal(decision(p, 'running').muted, false)
  assert.deepEqual(decision(p, 'running', true, true), { muted: true, play: false })
  assert.deepEqual(decision(p, 'running', false), { muted: true, play: false })
  p = model.transition(p, 'pause')
  for (const phase of ['idle', 'running', 'waiting', 'running']) {
    p = model.transition(p, 'activity', phase)
    assert.equal(decision(p, phase).play, false)
  }
  p = model.transition(p, 'play', 'idle')
  assert.equal(decision(p, 'idle').play, true)
  p = model.transition(p, 'activity', 'waiting')
  assert.equal(decision(p, 'waiting').play, false)
  assert.equal(decision(model.transition(p, 'activity', 'idle'), 'idle').play, false)
  p = model.transition(p, 'follow')
  assert.equal(decision(p, 'idle').play, true)
})

test('one boss action hides all visible occurrences and is released with the last panel', () => {
  const boss = model.createPrivacy()
  const hide1 = boss.visible('one'), hide2 = boss.visible('two')
  const updates = []
  const off = boss.subscribe(() => updates.push(boss.snapshot()))
  boss.toggle(); hide1(); boss.toggle(); hide2(); off()
  assert.deepEqual(updates, [true, false])
  assert.equal(boss.available(), false)
})

test('a wheel gesture changes one item, then rearms after rest or reversal; pinch and sideways movement pass', () => {
  const wheel = model.wheelStep()
  const move = (deltaY, time, extra = {}) => wheel({ deltaX: 0, deltaMode: 0, deltaY, ...extra }, time)
  assert.deepEqual([move(12, 0), move(13, 14), move(18, 22), move(60, 45), move(42, 250), move(-55, 263)], [0, 0, 1, 0, 1, -1])
  assert.equal(move(80, 500, { ctrlKey: true }), 0)
  assert.equal(move(80, 500, { deltaX: 90 }), 0)
  assert.equal(move(3, 550, { deltaMode: 1 }), 1)
})

test('Client RPC calls the Phase 1 channel; login, background, feed, media, comments and paging use agreed payloads', async t => {
  let auth = { status: 'login_required', loggedIn: false }
  let videos = [clip('12'), clip('13')]
  const calls = []
  const call = model.createRpc({ rpc: { async call(channel, name, params, signal) {
    assert.equal(channel, '/api')
    assert.ok(signal instanceof AbortSignal)
    calls.push([name, params])
    const methods = { 'auth/status': auth, 'auth/complete': auth,
      'auth/login': { status: 'pending', expiresAt: Date.now() + 60_000, qr: 'data:image/png;base64,iVBOR' },
      'browser/login': { mode: 'headed' }, 'browser/background': { mode: 'headless' },
      'feed/list': { items: videos }, 'media/url': ticket(params.awemeId || '1'), 'comments/list': { items: [{ id: '1', text: '热评' }] } }
    return { ok: true, value: methods[name.slice('douyin-moyu/'.length)] }
  } } })
  const player = new model.Player(call)
  t.after(() => player.stop())
  await player.start()
  assert.equal(player.state.auth, 'login_required')
  assert.equal(calls.length, 1)
  await player.openLogin()
  assert.match(player.state.cliLogin.qr, /^data:image/)
  auth = signedIn
  await player.checkAuth()
  await settle()
  assert.equal(player.state.cliLogin, null)
  assert.ok(calls.some(([name]) => name === 'douyin-moyu/auth/complete'))
  await player.openWebsiteLogin()
  assert.equal(player.state.loginOpen, true)
  await player.background()
  assert.equal(player.state.loginOpen, false)
  assert.equal(player.clip.awemeId, '12')
  await player.showComments()
  assert.equal(player.state.comments.items[0].text, '热评')
  player.step(1)
  assert.equal(player.clip.awemeId, '12')
  player.closeComments()
  player.step(1); await settle()
  assert.equal(player.clip.awemeId, '13')
  videos = [clip('13'), clip('14'), clip('14')]
  await player.step(1); await settle()
  assert.equal(player.clip.awemeId, '14')
  assert.equal(player.state.items.length, 3)
  await player.step(1)
  assert.equal(player.state.feed, 'no-more')
  assert.ok(calls.some(([name, args]) => name === 'douyin-moyu/comments/list' && args.awemeId === '12'))
  assert.ok(calls.some(([name, args]) => name === 'douyin-moyu/feed/list' && args.limit === 15))
})

test('switching videos aborts stale media and comments, and a late next-batch response cannot undo a previous step', async t => {
  const oldMedia = Promise.withResolvers(), oldComments = Promise.withResolvers(), batch = Promise.withResolvers()
  const signals = []
  let first = true
  const player = new model.Player(async (method, params, signal) => {
    if (method === 'auth/status') return signedIn
    if (method === 'feed/list') {
      if (first) { first = false; return { items: [clip('1'), clip('2')] } }
      signals.push(signal); return batch.promise
    }
    if (method === 'media/url' && params.awemeId === '2') { signals.push(signal); return oldMedia.promise }
    if (method === 'comments/list') { signals.push(signal); return oldComments.promise }
    return ticket(params.awemeId)
  })
  t.after(() => player.stop()); await player.start(); await settle()
  player.step(1); void player.showComments(); player.closeComments(); void player.step(1)
  player.step(-1)
  oldMedia.resolve(ticket('2')); oldComments.resolve({ items: [{ id: 'stale' }] }); batch.resolve({ items: [clip('3')] })
  await settle()
  assert.equal(player.clip.awemeId, '1')
  assert.equal(player.state.media.url, ticket('1').url)
  assert.equal(player.state.comments.open, false)
  assert.ok(signals.every(s => s.aborted))
})

test('a malformed media ticket, native playback failure and RPC errors retain only the official watch fallback', async t => {
  const video = { ...clip('91'), watchUrl: 'https://example.invalid/leave' }
  let media = { url: 'https://example.invalid/x', expiresAt: Date.now() + 1000 }
  const opened = []
  const player = new model.Player(async (method, params) => {
    if (method === 'browser/watch') { opened.push(params.awemeId); return {mode:'headed'} }
    return method === 'auth/status' ? signedIn : method === 'feed/list' ? { items: [video] } :
      method === 'media/status' ? { httpStatus: 403 } : media
  })
  t.after(() => player.stop()); await player.start(); await settle()
  assert.equal(player.state.media.status, 'error')
  assert.equal(model.watchUrl(player.clip), 'https://www.douyin.com/video/91')
  media = ticket('91'); await player.loadMedia()
  player.mediaError('stale')
  assert.equal(player.state.media.status, 'ready')
  await player.mediaError(media.url, 4)
  assert.equal(player.state.media.status, 'error')
  assert.equal(player.state.media.httpStatus, 403)
  assert.deepEqual(opened, [])
  await player.openOfficial()
  assert.deepEqual(opened, ['91'])
  const rejected = model.createRpc({ rpc: { call: () => ({ ok: false, error: { message: '站点拒绝' } }) } })
  await assert.rejects(rejected('feed/list', {}, new AbortController().signal), /站点拒绝/)
})

test('a recheck after an account change, logout or loss of status clears previous account data', async t => {
  let account = '1'
  const player = new model.Player(async (method, params) => {
    if (method === 'auth/status') {
      if (account === 'error') throw new Error('offline')
      return account ? { ...signedIn, user: { id: account } } : { status: 'login_required' }
    }
    if (method === 'feed/list') return { items: [clip(account)] }
    return ticket(params.awemeId)
  })
  t.after(() => player.stop())
  await player.start(); await settle()
  account = '2'; await player.checkAuth(); await settle()
  assert.deepEqual(player.state.items.map(v => v.awemeId), ['2'])
  account = ''; await player.checkAuth()
  assert.equal(player.state.auth, 'login_required')
  assert.deepEqual(player.state.items, [])
  account = 'error'; await player.checkAuth()
  assert.equal(player.state.auth, 'unknown')
  assert.equal(player.state.media.status, 'idle')
})

test('closing a tab cancels the login probe and a remount ignores the old reply', async t => {
  const late = Promise.withResolvers()
  let original
  const player = new model.Player(async (_, params, signal) => {
    if (!original) { original = signal; return late.promise }
    return { status: 'login_required', loggedIn: false }
  })
  t.after(() => player.stop())
  const pending = player.start()
  player.stop()
  assert.ok(original.aborted)
  await player.start()
  late.resolve(signedIn); await pending
  assert.equal(player.state.auth, 'login_required')
  assert.equal(player.clip, undefined)
})

function watchReport(id = '11') {
  return { video: { ...clip(id), author: { nickname: '作者' } }, comments: [{ text: '测试热评', author: { nickname: '观众' }, digg: 4 }],
    frames: [{ timeMs: 100, data: '/9j/fixture', mediaType: 'image/jpeg' }], issues: [] }
}

test('one-click review queues selected media once on its captured session; a confirmed model image rejection retries text with the same id', async t => {
  const calls = [], prompts = []
  const player = new model.Player(async (method, params) => {
    calls.push([method, params])
    if (method === 'auth/status') return signedIn
    if (method === 'feed/list') return { items: [clip('11')] }
    if (method === 'watch/prepare') return watchReport()
    if (method === 'history/watch') return { viewId: params.viewId }
    return ticket('11')
  })
  const session = { async prompt(parts, mode, _signal, id) {
    prompts.push({ parts, mode, id })
    return parts.some(p => p.type === 'image') ? { ok: false, error: { details: { reason: 'MODEL_DOES_NOT_SUPPORT_IMAGES' } } } :
      { ok: true, value: { accepted: true } }
  } }
  const binding = id => id === 'mine' ? { session } : undefined
  t.after(() => player.stop()); await player.start(); await settle()
  assert.equal(calls.some(([method]) => method === 'history/watch'), false)
  await Promise.all([player.markWatched('mine'), player.markWatched('mine')]); await player.markWatched('mine')
  assert.equal(calls.filter(([method]) => method === 'history/watch').length, 1)
  await Promise.all([player.shareCurrent('mine', binding), player.shareCurrent('mine', binding)])
  await player.shareCurrent('mine', binding)
  assert.equal(prompts.length, 2)
  assert.equal(prompts[0].id, prompts[1].id)
  assert.deepEqual(prompts.map(p => p.mode), ['queue', 'queue'])
  assert.ok(prompts[0].parts[0].text.includes('测试热评') && prompts[0].parts[0].text.includes(player.view.id))
  assert.equal(prompts[0].parts[1].type, 'image')
  assert.equal(prompts[1].parts.length, 1)
  assert.match(prompts[1].parts[0].text, /model-no-image/)
  assert.equal(player.state.share, 'text-only')
  assert.equal(calls.find(([m]) => m === 'watch/prepare')[1].viewId, calls.find(([m]) => m === 'history/watch')[1].viewId)
})

test('switching clips, closing the panel or losing the session binding prevents an old preparation from sending', async () => {
  for (const change of ['clip', 'hide', 'binding', 'close']) {
    const pending = Promise.withResolvers()
    const player = new model.Player(async (method, p) => method === 'auth/status' ? signedIn :
      method === 'feed/list' ? { items: [clip('11'), clip('12')] } : method === 'watch/prepare' ? pending.promise : ticket(p.awemeId))
    let delivered = 0
    let session = { prompt: () => { delivered++; return { ok: true, value: { accepted: true } } } }
    try {
      await player.start(); await settle()
      const sharing = player.shareCurrent('mine', () => ({ session }))
      if (change === 'clip') player.step(1)
      if (change === 'hide') player.cancelShare()
      if (change === 'binding') session = { ...session }
      if (change === 'close') player.stop()
      pending.resolve(watchReport())
      await sharing
      assert.equal(delivered, 0, change)
    } finally { player.stop() }
  }
})

test('an ambiguous prompt transport failure does not resend a possible external message', async t => {
  const player = new model.Player(async (method, p) => method === 'auth/status' ? signedIn :
    method === 'feed/list' ? { items: [clip('11')] } : method === 'watch/prepare' ? watchReport() : ticket(p.awemeId))
  t.after(() => player.stop()); await player.start(); await settle()
  let attempts = 0
  const session = { prompt() { attempts++; throw new Error('连接中断') } }
  await player.shareCurrent('mine', () => ({ session }))
  assert.equal(player.state.share, 'error')
  assert.equal(attempts, 1)
})

test('stored companion defaults apply once and never replace a manual choice in the same player', async () => {
  let prefer = false
  const player = new model.Player(async () => ({ status: 'login_required', companionDefault: prefer }))
  await player.start()
  assert.equal(player.state.companionDefault, false)
  prefer = true
  await player.checkAuth()
  assert.equal(player.state.companionDefault, false)
  let policy = model.transition(model.initialPolicy, 'default', false)
  assert.equal(policy.follow, false)
  policy = model.transition(policy, 'follow')
  assert.equal(model.transition(policy, 'default', false).follow, true)
  player.stop()
})

test('the sidebar retries the blocked read only after manual confirmation and keeps ordinary denials separate', async t => {
  const trace = []
  let blocked = true
  const player = new model.Player(model.createRpc({ rpc: { async call(_c, name, args) {
    const key = name.split('/').slice(1).join('/')
    trace.push(key)
    if (key === 'auth/status') return { ok: true, value: signedIn }
    if (key === 'feed/list' && blocked) return { ok: false, error: { code: 'moyu/verification-required', message: '请手动验证',
      details: { id: 'fixture', kind: 'captcha', opened: false } } }
    if (key === 'browser/verify') return { ok: true, value: { id: args.id, kind: 'captcha', opened: true } }
    if (key === 'browser/verify/finish') { blocked = false; return { ok: true, value: { mode: 'headed', verificationVersion: 'cleared' } } }
    return { ok: false, error: { code: 'moyu/site-denied', message: '访问被拒绝' } }
  } } }))
  t.after(() => player.stop())
  await player.start()
  await settle()
  assert.deepEqual(trace, ['auth/status', 'feed/list'])
  assert.equal(player.state.verification.opened, false)
  await player.verify()
  assert.equal(player.state.verification.opened, true)
  assert.equal(trace.filter(x => x === 'feed/list').length, 1)
  await player.verify(true)
  await settle()
  assert.equal(player.state.verification, null)
  assert.equal(player.state.feedError, '访问被拒绝')
  assert.deepEqual(trace, ['auth/status', 'feed/list', 'browser/verify', 'browser/verify/finish', 'feed/list'])
})

test('website sign-in keeps CLI authorization and resumes the feed when the manual window closes successfully', async t => {
  const calls = []
  let status = 'pending'
  const player = new model.Player(model.createRpc({ rpc: { async call(_channel, method, args) {
    calls.push(method)
    if (method.endsWith('auth/status')) return { ok: true, value: { ...signedIn, user: { id: 'old' } } }
    if (method.endsWith('browser/login')) return { ok: true, value: { mode: 'headed' } }
    if (method.endsWith('browser/login/status')) return { ok: true, value: { status } }
    if (method.endsWith('feed/list') && status === 'ready') return { ok: true, value: { items: [clip('81')] } }
    if (method.endsWith('media/url')) return { ok: true, value: ticket(args.awemeId) }
    return { ok: false, error: { code: 'moyu/not-logged-in', message: '官网要求登录', details: {} } }
  } } }))
  t.after(() => player.stop())
  await player.start(); await settle()
  assert.equal(player.state.auth, 'authenticated')
  assert.equal(player.account, 'old')
  assert.equal(player.state.feed, 'login-required')
  assert.equal(player.state.feedError, '官网要求登录')
  await player.openWebsiteLogin()
  assert.equal(player.state.loginOpen, true)
  await player.checkWebsiteLogin()
  assert.equal(player.state.loginOpen, true)
  assert.equal(calls.filter(c => c.endsWith('feed/list')).length, 1)
  status = 'ready'
  await player.checkWebsiteLogin()
  await settle()
  assert.equal(player.state.loginOpen, false)
  assert.equal(player.clip.awemeId, '81')
  assert.equal(calls.filter(c => c.endsWith('feed/list')).length, 2)
})

test('a user-requested background retry replaces a hidden-tab timeout and clears obsolete diagnostics', async t => {
  const methods = []
  const details = { requestedUrl: 'https://www.douyin.com/', pageUrl: 'https://www.douyin.com/jingxuan',
    browserMode: 'headed', visibility: 'hidden', apiPaths: [] }
  let background = false
  const player = new model.Player(async (method, args) => {
    methods.push(method)
    if (method === 'auth/status') return signedIn
    if (method === 'browser/background') { background = true; return { mode: 'headless' } }
    if (method === 'feed/list' && !background) throw Object.assign(new Error('未读到视频'), { code: 'moyu/data-unavailable', details })
    if (method === 'feed/list') return { items: [clip('77')] }
    return ticket(args.awemeId)
  })
  t.after(() => player.stop())
  await player.start(); await settle()
  assert.deepEqual(player.state.feedDiagnostics, details)
  await player.background(true); await settle()
  assert.equal(player.clip.awemeId, '77')
  assert.equal(player.state.feedDiagnostics, null)
  assert.deepEqual(methods, ['auth/status', 'feed/list', 'browser/background', 'feed/list', 'media/url'])
})

test('only the visible failed startup can reconnect and a second failed navigation does not loop', async t => {
  const pending = Promise.withResolvers()
  let reads = 0, probes = 0
  const player = new model.Player(async (method, args) => {
    if (method === 'auth/status') return signedIn
    if (method === 'feed/connection') return ++probes === 1 ? pending.promise : { reachable: true }
    if (method === 'feed/list') {
      if (++reads <= 2) throw Object.assign(new Error('connection closed'), { code: 'moyu/navigation-failed',
        details: { requestedUrl: 'https://www.douyin.com/', networkCode: 'net::ERR_CONNECTION_CLOSED' } })
      return { items: [clip('77')] }
    }
    if (method === 'media/url') return ticket(args.awemeId)
    assert.fail(method)
  })
  t.after(() => player.stop())
  await player.start(); await settle()
  const first = new AbortController(), active = new AbortController()
  const hidden = player.recoverConnection(first.signal)
  first.abort()
  pending.resolve({ reachable: true })
  await hidden
  assert.equal(reads, 1)
  await player.recoverConnection(active.signal)
  assert.equal(reads, 2)
  assert.equal(player.state.feedDiagnostics.retryConnection, false)
  await player.recoverConnection(active.signal)
  assert.equal(probes, 2)
  await player.fetchFeed(); await settle()
  assert.equal(player.clip.awemeId, '77')
  assert.equal(player.state.feedDiagnostics, null)
})

test('a delayed sidebar poll cannot restore a gate after Done has retried its read', async t => {
  const old = { id: 'old', kind: 'captcha', opened: true, version: 'open' }
  const poll = Promise.withResolvers()
  let reads = 0
  const player = new model.Player(async method => {
    if (method === 'sidebar/updates') return poll.promise
    if (method === 'browser/verify/finish') return { mode: 'headed', verificationVersion: 'finished' }
    if (method === 'feed/list') { reads++; return { items: [] } }
    assert.fail(method)
  })
  player.active = true
  player.update({ auth: 'authenticated', verification: old })
  player.verificationVersion = old.version
  player.retryRead = 'feed'
  const ctl = new AbortController()
  t.after(() => { ctl.abort(); player.stop() })
  const listening = player.listen('mine', ctl.signal)
  await player.verify(true)
  poll.resolve({ verification: old, verificationVersion: old.version, push: null })
  await settle()
  ctl.abort(); await listening
  assert.equal(player.state.verification, null)
  assert.equal(player.verificationVersion, 'finished')
  assert.equal(reads, 1)
})

test('completion in Settings clears the sidebar gate and resumes only the interrupted read', async t => {
  const calls = []
  const player = new model.Player(async (method, args) => {
    calls.push(method)
    if (method === 'sidebar/updates') {
      assert.equal(args.verificationVersion, 'opened')
      return { push: null, verification: null, verificationVersion: 'complete' }
    }
    if (method === 'comments/list') return { items: [] }
    assert.fail(method)
  })
  player.active = true
  player.verificationVersion = 'opened'
  player.retryRead = 'comments'
  player.update({ auth: 'authenticated', items: [clip('67')], comments: { open: true, status: 'error', items: [] },
    verification: { id: 'v', kind: 'captcha', opened: true, version: 'opened' } })
  const ctl = new AbortController()
  t.after(() => { ctl.abort(); player.stop() })
  const listening = player.listen('mine', ctl.signal)
  await settle(); ctl.abort(); await listening
  assert.equal(player.state.verification, null)
  assert.equal(player.state.comments.status, 'ready')
  assert.deepEqual(calls, ['sidebar/updates', 'comments/list'])
})

test('login polling shares an in-flight check, and switching clips cancels stale danmaku without touching playback', async t => {
  const pendingAuth = Promise.withResolvers(), first = Promise.withResolvers()
  let checks = 0, firstSignal, loads = 0
  const player = new model.Player(async (method, p, signal) => {
    if (method === 'auth/status') { checks++; return pendingAuth.promise }
    if (method === 'feed/list') return { items: [clip('11'), clip('22')] }
    if (method === 'media/url') return ticket(p.awemeId)
    if (method === 'danmaku/list') {
      loads++
      if (p.awemeId === '11') { firstSignal = signal; return first.promise }
      return { source: 'comments', items: [{ id: 'new', text: '新片热评' }] }
    }
    assert.fail('unexpected request ' + method)
  })
  t.after(() => player.stop())
  const initial = player.start()
  await player.checkAuth()
  assert.equal(checks, 1)
  pendingAuth.resolve(signedIn)
  await initial
  await new Promise(resolve => setImmediate(resolve))
  const old = player.loadDanmaku()
  await player.loadDanmaku()
  assert.equal(loads, 1)
  player.step(1)
  assert.ok(firstSignal.aborted)
  assert.deepEqual(player.state.danmaku.items, [])
  await new Promise(resolve => setImmediate(resolve))
  await player.loadDanmaku()
  first.resolve({ source: 'native', items: [{ id: 'old', text: '旧片' }] }); await old
  assert.equal(player.state.media.status, 'ready')
  assert.equal(player.state.danmaku.source, 'comments')
  assert.equal(player.state.danmaku.items[0].id, 'new')
  player.suspendDanmaku(); await player.loadDanmaku()
  assert.equal(loads, 2)
})

test('a transient auth check preserves the confirmed playlist; explicit sign-out clears it', async t => {
  let auth = signedIn
  const player = new model.Player(async (method, params) => {
    if (method === 'auth/status') {
      if (auth instanceof Error) throw auth
      return auth
    }
    return method === 'feed/list' ? { items: [clip('81')] } : ticket(params.awemeId)
  })
  t.after(() => player.stop())
  await player.start()
  await new Promise(resolve => setImmediate(resolve))
  for (const transient of [{ status: 'unknown' }, Error('offline')]) {
    auth = transient
    await player.checkAuth()
    assert.equal(player.clip.awemeId, '81')
    assert.equal(player.state.media.status, 'ready')
  }
  auth = { status: 'login_required' }
  await player.checkAuth()
  assert.equal(player.clip, undefined)
})

test('a missing grant or a temporary CLI refresh failure preserves web playback and rechecks only comments', async t => {
  for (const code of ['cli-auth-required', 'cli-scope-required', 'cli-refresh-failed', 'cli-network']) {
    let unavailable = true
    const calls = []
    const player = new model.Player(async (method, args) => {
      calls.push(method)
      if (method === 'auth/status') return signedIn
      if (method === 'feed/list') return { items: [clip('51')] }
      if (method === 'media/url') return ticket(args.awemeId)
      if (method === 'comments/list' && unavailable) throw Object.assign(new Error('不可用'), { code: 'moyu/' + code })
      if (method === 'comments/list') return { items: [{ id: '1', text: '恢复' }] }
      assert.fail(method)
    })
    t.after(() => player.stop())
    await player.start(); await settle()
    const url = player.state.media.url
    player.progress(15.4)
    await player.showComments()
    assert.equal(player.state.webOnly, true)
    assert.equal(player.state.cliIssue.needsGrant, code === 'cli-auth-required' || code === 'cli-scope-required')
    assert.equal(player.state.media.url, url)
    unavailable = false
    await player.checkAuth(); await settle()
    assert.equal(player.state.cliIssue, null)
    assert.equal(player.state.comments.items[0].text, '恢复')
    assert.equal(player.view.positionMs, 15400)
    assert.equal(calls.filter(m => m === 'feed/list').length, 1)
    assert.equal(calls.filter(m => m === 'media/url').length, 1)
  }
})

test('an offline CLI at startup offers working website playback and a bounded one-shot retry after 502', async t => {
  const loads = []
  const player = new model.Player(async (method, args) => {
    if (method === 'auth/status') throw Object.assign(new Error('暂时无法续期'), { code: 'moyu/cli-refresh-failed' })
    if (method === 'feed/list') return { items: [clip('81')] }
    if (method === 'media/url') { loads.push(args); return ticket(String(loads.length)) }
    if (method === 'media/status') return { httpStatus: null, relayStatus: 502, reason: 'media-timeout' }
    assert.fail(method)
  })
  t.after(() => player.stop())
  await player.start(); await settle()
  assert.equal(player.state.webOnly, true)
  assert.equal(player.state.media.status, 'ready')
  player.progress(15.2)
  await player.mediaError(player.state.media.url, 4); await settle()
  assert.equal(player.view.positionMs, 15200)
  assert.deepEqual(loads[1], { awemeId: '81', refresh: true })
  await player.mediaError(player.state.media.url, 4)
  assert.equal(loads.length, 2)
  assert.equal(player.state.media.reason, 'media-timeout')
})

test('an evicted relay ticket is rechecked once before its TTL without forcing a website refresh', async t => {
  const loads = []
  const player = new model.Player(async (method, args) => {
    if (method === 'auth/status') return { status: 'authenticated', loggedIn: true }
    if (method === 'feed/list') return { items: [clip('81')] }
    if (method === 'media/url') { loads.push(args); return ticket(String(loads.length)) }
    if (method === 'media/status') return { httpStatus: null, relayStatus: null }
    assert.fail(method)
  })
  t.after(() => player.stop())
  await player.start(); await settle()
  await player.mediaError(player.state.media.url, 4); await settle()
  assert.deepEqual(loads[1], { awemeId: '81' })
  await player.mediaError(player.state.media.url, 4); await settle()
  assert.equal(loads.length, 2)
})

test('reopening an acknowledged recommendation queue cannot resurrect dismissed entries or switch sessions', async t => {
  const a = { id: 'a', clip: clip('11') }, b = { id: 'b', clip: clip('22') }
  const ack = [], updates = []
  const player = new model.Player(async (method, args, signal) => {
    if (method === 'sidebar/updates') {
      const result = Promise.withResolvers()
      updates.push(result)
      signal.addEventListener('abort', () => result.resolve({}), { once: true })
      return result.promise
    }
    if (method === 'sidebar/ack') { ack.push(args); return {} }
    if (method === 'media/url') return ticket(args.awemeId)
    assert.fail(method)
  })
  player.active = true
  const ctrl = new AbortController()
  const listener = player.listen('mine', ctrl.signal)
  t.after(async () => { ctrl.abort(); await listener; player.stop() })
  updates[0].resolve({ queue: [a, b], push: a })
  await settle()
  assert.equal(player.state.push.id, 'a')
  player.dismissPush('mine')
  updates[1].resolve({ queue: [a, b] })
  await settle()
  assert.equal(player.state.push.id, 'b')
  player.acceptPush('mine')
  assert.equal(player.clip.awemeId, '22')
  assert.equal(player.state.queue.length, 0)
  assert.deepEqual(ack, [{ sessionId: 'mine', id: 'a' }, { sessionId: 'mine', id: 'b' }])
})
