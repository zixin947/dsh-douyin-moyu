import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { runtimeConfig } from './config.js'
import { SidebarPush } from './sidebar.js'
import { Verification } from './verification.js'
import { BrowserManager, dataDirectory, findExecutable } from './browser.js'
import { authStatus, exportPreferences, importPreferences, openLogin } from './auth.js'
import { LoginSession } from './session.js'
import { getComments } from './douyin.js'
import { getDanmaku } from './danmaku.js'
import { MoyuError } from './errors.js'
import { MediaProxy } from './proxy.js'
import { createLibrary, idOf, limitOf } from './library.js'
import { localDay } from './history.js'
import { registerTools } from './tools.js'

export { Config } from './config.js'

export const name = 'dsh-douyin-moyu'
export const inject = ['connection']
export const channel = '/api'

export const namespace = 'douyin-moyu/'

function parameters(value, keys) {
  const args = value ?? {}
  if (typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !keys.includes(key))) {
    throw new MoyuError('invalid-input', '请求中含有不支持的参数。')
  }
  return args
}

export function createHost(input = {}, dependencies = {}) {
  const config = runtimeConfig(input)
  const dir = dataDirectory(config)
  const session = new LoginSession(dir)
  const { browser = new BrowserManager(config, undefined, () => session.startupMode()), media = new MediaProxy(), readers } = dependencies
  let loginWindow
  const lifetime = new AbortController()
  const pushes = new SidebarPush()
  const verification = new Verification(() => pushes.wake())
  const guard = () => verification.guard()
  const withPage = (signal, action, options = {}) => browser.run(async (running, active) => {
    guard()
    const continued = options.siteRead && !options.decodeVideo ? verification.readWindow(running, options.feed) : null
    try {
      if (options.auth && loginWindow?.running === running && !loginWindow.page.signal.aborted) {
        if (Date.now() - loginWindow.lastCheck < 15_000 && await session.hasTicket(loginWindow.page, active) === false) {
          return { status: 'login_required', loggedIn: false, user: null }
        }
        loginWindow.lastCheck = Date.now()
      }
      const read = async (page, displayed) => {
        if (options.siteRead && !options.decodeVideo) await session.prepare(running, page, active)
        return action(page, active, displayed, running)
      }
      if (continued) return await read(continued.page, continued.displayedFeed)
      return await running.withPage(page => read(page, false), active,
        { ...options, primaryInWindow: (options.feed || options.auth) && loginWindow?.running !== running })
    } catch (error) {
      if (options.activeInHeadless && error instanceof MoyuError && error.details.requestedUrl) {
        error.details.browserMode = running.mode
        if (continued) error.details.inVerificationWindow = true
      }
      verification.capture(error, running, continued?.page)
    }
  }, { signal, beforeStart: guard, retryOnDisconnect: options.retryOnDisconnect === true,
    existing: options.siteRead && !options.decodeVideo ? verification.readOwner : undefined })
  const readPage = (signal, action, options) => withPage(signal, action, { ...options, siteRead: true, retryOnDisconnect: true })
  const library = createLibrary({ withPage: readPage, media, dir, readers, pushes })
  async function diagnostics() {
    const profilePath = join(dir, 'chrome-profile')
    const profile = await lstat(profilePath).catch(error => { if (error.code !== 'ENOENT') throw error })
    let executable = null, browserError = null
    try { executable = await findExecutable(config) } catch (error) {
      if (!(error instanceof MoyuError)) throw error
      browserError = error.message
    }
    return { mode: browser.mode, ...browser.diagnostics, executable, browserError, profilePath,
      profileExists: !!profile?.isDirectory(), companionDefault: config.companionDefault,
      allowInteractions: config.allowInteractions, verification: verification.status, verificationVersion: verification.version,
      session: session.status }
  }
  const methods = new Map([
    ['browser/status', [[], () => ({ mode: browser.mode })]],
    ['browser/watch', [['awemeId'], ({ awemeId }, signal) => {
      const url = library.officialVideo(awemeId)
      return browser.run((running, active) => { guard(); return running.watch(url, active) }, { mode: 'headed', signal, beforeStart: guard })
    }]],
    ['settings/status', [[], diagnostics]],
    ['browser/verify', [['id'], ({ id }, signal) => verification.open(browser, id, signal)]],
    ['browser/verify/finish', [['id'], ({ id }, signal) => verification.finish(browser, id, signal,
      (mode, active) => session.rememberMode(mode, active))]],
    ['auth/login', [[], (_, signal) => browser.run(async (running, active) => {
      const page = await running.primaryPage(active)
      await session.prepare(running, page, active)
      const result = await openLogin(running, active)
      loginWindow = { running, page, lastCheck: Date.now() }
      return result
    }, { mode: 'headed', signal, beforeStart: guard })]],
    ['browser/background', [[], (_, signal) => browser.run(async (running, active) => {
      loginWindow = null
      await session.rememberMode(running.mode, active)
      return { mode: running.mode }
    }, { mode: 'headless', signal, beforeStart: guard })]],
    ['auth/status', [[], async (_, signal) => ({ ...await readPage(signal, async (page, active, _, running) => {
      const result = await authStatus(page, active, await session.hasTicket(page, active), () => session.signedOut())
      if (result.loggedIn) {
        loginWindow = null
        await session.confirmed(page, running.mode, active)
      }
      return result
    }, { auth: true }), companionDefault: config.companionDefault })]],
    ['preferences/export', [[], (_, signal) => withPage(signal, (page, active) => exportPreferences(page, dir, active))]],
    ['preferences/import', [[], (_, signal) => withPage(signal, (page, active) => importPreferences(page, dir, active))]],
    ['feed/list', [['limit'], ({ limit }, signal) => library.feed(limit, signal)]],
    ['danmaku/list', [['awemeId', 'limit'], ({ awemeId, limit }, signal) => {
      const id = idOf(awemeId), count = limitOf(limit, 50, 32)
      return readPage(signal, (page, active) => getDanmaku(page, id, count, active))
    }]],
    ['comments/list', [['awemeId', 'limit'], ({ awemeId, limit }, signal) => {
      const id = idOf(awemeId)
      const count = limitOf(limit, 50)
      return readPage(signal, (page, active) => getComments(page, id, count, active))
    }]],
    ['media/url', [['awemeId'], ({ awemeId }, signal) => library.mediaAddress(awemeId, signal)]],
    ['media/status', [['awemeId', 'ticket'], ({ awemeId, ticket }) => media.playbackStatus(idOf(awemeId), ticket)]],
    ['watch/prepare', [['sessionId', 'viewId', 'awemeId'], (a, signal) => library.prepare(a.sessionId, a.viewId, a.awemeId, signal)]],
    ['history/watch', [['sessionId', 'viewId', 'awemeId'], (a, signal) => library.recordWatch(a.sessionId, a.viewId, a.awemeId, signal)]],
    ['history/list', [['sessionId', 'day', 'limit'], a => library.history.query(a.sessionId, a.day, a.limit)]],
    ['history/daily', [['sessionId', 'day', 'limit'], a => library.history.query(a.sessionId, a.day ?? localDay(), a.limit)]],
    ['sidebar/updates', [['sessionId', 'after', 'verificationVersion'], async (a, signal) => {
      if (a.verificationVersion != null && (typeof a.verificationVersion !== 'string' || a.verificationVersion.length > 64)) {
        throw new MoyuError('invalid-input', '验证状态版本无效。')
      }
      const changed = a.verificationVersion !== undefined && a.verificationVersion !== verification.version
      const update = await library.pushes.wait(a.sessionId, a.after, signal, changed)
      return { ...update, verification: verification.status, verificationVersion: verification.version }
    }]],
  ])
  let disposed = false
  return {
    library, withPage, config,
    endpoints: [...methods.keys()],
    async handle(endpoint, payload, signal) {
      try {
        if (disposed) throw new MoyuError('disposed', '插件已停用。')
        signal?.throwIfAborted()
        const method = methods.get(endpoint)
        if (!method) throw new MoyuError('unknown-method', '找不到此插件方法。')
        const args = parameters(payload, method[0])
        const active = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
        return { ok: true, value: await method[1](args, active) }
      } catch (error) {
        let code = 'internal'
        let message = 'Host 操作失败。'
        if (signal?.aborted || error?.name === 'AbortError') {
          code = 'cancelled'
          message = '操作已取消。'
        } else if (error instanceof MoyuError) {
          code = error.code
          message = error.message
        }
        return { ok: false, error: { code: 'moyu/' + code, message, details: error instanceof MoyuError ? error.details : {} } }
      }
    },
    async dispose() {
      disposed = true
      lifetime.abort()
      verification.dispose()
      await Promise.all([browser.dispose(), media.dispose(), library.dispose()])
    },
  }
}

// Exact routes share DSH's authenticated /api carrier with the Gateway.
// Keep the standard Connection envelope so the Client can use its rpc.call().
export function apply(ctx, config = {}) {
  const host = createHost(config)
  ctx.effect(() => () => host.dispose(), name + ' browser and media')
  ctx.inject(['settings'], scope => scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber)))
  ctx.inject(['tools'], scope => registerTools(scope, host.library, host.config, host.withPage))
  for (const endpoint of host.endpoints) {
    const method = namespace + endpoint
    ctx.connection.fetch.register({
      path: channel + '/' + method, methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
          return new Response(null, { status: 415 })
        }
        if (Number(request.headers.get('content-length')) > 8192) return new Response(null, { status: 413 })
        const raw = await request.text()
        if (Buffer.byteLength(raw) > 8192) return new Response(null, { status: 413 })
        let envelope
        try { envelope = JSON.parse(raw) } catch { return new Response(null, { status: 400 }) }
        if (envelope?.type !== 'client-request' || envelope.method !== method ||
            typeof envelope.rpcId !== 'string' || !envelope.rpcId || envelope.rpcId.length > 128) {
          return new Response(null, { status: 400 })
        }
        const result = await host.handle(endpoint, envelope.payload, request.signal)
        return Response.json({ type: 'server-response', rpcId: envelope.rpcId, result }, {
          headers: { 'cache-control': 'no-store' },
        })
      },
    })
  }
}
