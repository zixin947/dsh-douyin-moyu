import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { runtimeConfig } from './config.js'
import { SidebarPush } from './sidebar.js'
import { Verification } from './verification.js'
import { BrowserManager, createFrameBrowser, dataDirectory, findExecutable } from './browser.js'
import { isWebsiteSignedIn, openWebsiteLogin, websiteProfile } from './auth.js'
import { ConfirmedActions, SessionDrafts } from './actions.js'
import { exportPreferences, importPreferences } from './preferences.js'
import { OpenCli } from './open-cli.js'
import { checkFeedConnection } from './connectivity.js'
import { DouyinDirect } from './direct.js'
import { SharedReads } from './reads.js'
import { MoyuError } from './errors.js'
import { MediaProxy } from './proxy.js'
import { createLibrary, idOf, limitOf } from './library.js'
import { websiteComments } from './douyin.js'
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
  const profilePath = join(dir, 'chrome-profile')
  const direct = new DouyinDirect(config)
  const check = dependencies.checkFeedConnection ?? (signal => checkFeedConnection(signal, undefined, direct))
  const { browser = new BrowserManager(config, undefined, process.platform === 'darwin' ? 'background' : 'headless', direct),
    frameBrowser = createFrameBrowser(config), media = new MediaProxy({ direct }), cli = new OpenCli(undefined, direct), readers } = dependencies
  let websiteLogin
  let websiteLoginStatus = 'closed'
  const lifetime = new AbortController()
  const networkChecks = new SharedReads(3000, 1)
  const pushes = new SidebarPush()
  const verification = new Verification(() => pushes.wake())
  const guard = () => verification.guard()
  const withPage = (signal, action, options = {}) => {
    if (options.decodeVideo) {
      return frameBrowser.run((running, active) => running.withPage(page => action(page, active), active, options),
        { signal, retryOnDisconnect: true })
    }
    return browser.run(async (running, active) => {
      guard()
      try {
        return await running.withPage(page => action(page, active), active, options)
      } catch (error) {
        if (options.activeInHeadless && error instanceof MoyuError && error.details.requestedUrl) {
          error.details.browserMode = running.mode
        }
        verification.capture(error)
      }
    }, { signal, beforeStart: guard, retryOnDisconnect: options.retryOnDisconnect === true })
  }
  const readPage = (signal, action, options) => withPage(signal, action, { ...options, retryOnDisconnect: true })
  async function observeWebsiteLogin(record) {
    const { running, page } = record
    const signal = AbortSignal.any([lifetime.signal, page.signal])
    try {
      while (websiteLogin === record && !signal.aborted) {
        await delay(3000, undefined, { signal })
        const signedIn = await browser.run((_, active) => isWebsiteSignedIn(page, active), {
          beforeStart: guard, existing: running, signal, finishedPage: ready => ready === true && page,
        }).catch(() => false)
        if (signedIn === true) {
          if (websiteLogin === record) websiteLoginStatus = 'ready'
          return
        }
      }
    } catch (error) {
      if (!signal.aborted) throw error
    } finally {
      if (websiteLogin === record) {
        websiteLogin = null
        if (websiteLoginStatus === 'pending') websiteLoginStatus = 'closed'
      }
    }
  }
  const commentPages = new SharedReads(25_000)
  const comments = async (id, limit, signal, cursor, parent) => {
    try { return await cli.comments(id, limit, signal, cursor, parent) }
    catch (error) {
      signal.throwIfAborted()
      if (parent || (cursor != null && cursor !== '0') ||
          !['cli-command-unavailable', 'cli-api-retired'].includes(error.code)) throw error
      const page = await commentPages.read(id, signal, active => readPage(active, (p, s) =>
        (readers?.websiteComments ?? websiteComments)(p, id, s), { activeInHeadless: true }))
      return { ...page, items: page.items.slice(0, limit) }
    }
  }
  const actions = new ConfirmedActions(cli, config)
  const drafts = new SessionDrafts()
  const library = createLibrary({ withPage: readPage, comments, cli, media, dir, readers, pushes })
  async function diagnostics() {
    const profile = await lstat(profilePath).catch(error => { if (error.code !== 'ENOENT') throw error })
    let executable = null, browserError = null
    try { executable = await findExecutable(config) } catch (error) {
      if (!(error instanceof MoyuError)) throw error
      browserError = error.message
    }
    return { mode: browser.mode, ...browser.diagnostics, executable, browserError, profilePath,
      profileExists: !!profile?.isDirectory(), companionDefault: config.companionDefault,
      allowInteractions: config.allowInteractions, allowPublishing: config.allowPublishing,
      directAvailable: process.platform === 'darwin', directDouyin: direct.enabled,
      verification: verification.status, verificationVersion: verification.version }
  }
  const auth = async (operation, signal) => {
    if (operation !== 'status') commentPages.clear()
    return { ...await cli[operation](signal), companionDefault: config.companionDefault }
  }
  const methods = new Map([
    ['browser/status', [[], () => ({ mode: browser.mode })]],
    ['browser/watch', [['awemeId'], ({ awemeId }, signal) => {
      const url = library.officialVideo(awemeId)
      return browser.run((running, active) => { guard(); return running.watch(url, active) }, { mode: 'headed', signal, beforeStart: guard })
    }]],
    ['settings/status', [[], diagnostics]],
    ['account/cli', [[], async (_, signal) => {
      const account = await cli.profile(signal)
      return { label: account.nickname + ' · ' + account.id.slice(-6) }
    }]],
    ['account/status', [[], async (_, signal) => {
      const [official, website] = await Promise.allSettled([cli.profile(signal), readPage(signal, (p, s) => websiteProfile(p, s))])
      signal.throwIfAborted()
      const describe = account => account.status === 'fulfilled'
        ? account.value.nickname + ' · ' + account.value.id.slice(-6)
        : account.reason instanceof MoyuError ? account.reason.message : '暂时无法确认'
      return { cli: describe(official), website: describe(website) }
    }]],
    ['browser/verify', [['id'], ({ id }, signal) => verification.open(browser, id, signal)]],
    ['browser/verify/finish', [['id'], ({ id }, signal) => verification.finish(browser, id, signal)]],
    ['browser/login', [[], (_, signal) => browser.run(async (running, active) => {
      const page = await openWebsiteLogin(running, active)
      if (websiteLogin?.page !== page) {
        const record = { running, page }
        websiteLogin = record
        websiteLoginStatus = 'pending'
        void observeWebsiteLogin(record)
      }
      return { mode: running.mode }
    }, { mode: 'headed', signal, beforeStart: guard })]],
    ['browser/login/status', [[], () => ({ status: websiteLoginStatus })]],
    ['browser/background', [[], (_, signal) => browser.run(running => {
      websiteLogin = null
      websiteLoginStatus = 'closed'
      return { mode: running.mode }
    }, { mode: browser.backgroundMode ?? 'headless', signal, beforeStart: guard })]],
    ['auth/status', [[], (_, signal) => auth('status', signal)]],
    ['auth/login', [[], (_, signal) => auth('login', signal)]],
    ['auth/complete', [[], (_, signal) => auth('complete', signal)]],
    ['preferences/export', [[], (_, signal) => withPage(signal, (page, active) => exportPreferences(page, dir, active))]],
    ['preferences/import', [[], (_, signal) => withPage(signal, (page, active) => importPreferences(page, dir, active))]],
    ['feed/list', [['limit'], ({ limit }, signal) => library.feed(limit, signal)]],
    ['feed/connection', [[], (_, signal) => networkChecks.read(direct.enabled, signal, check)]],
    ['catalog/list', [['source', 'keyword', 'sort', 'days', 'cursor', 'searchId', 'limit'], (a, signal) => library.catalog(a, signal)]],
    ['danmaku/list', [['awemeId', 'limit'], async ({ awemeId, limit }, signal) => {
      const { items } = await comments(idOf(awemeId), limitOf(limit, 50, 32), signal)
      return { source: items.length ? 'comments' : 'empty',
        items: items.map(({ id, text }) => ({ id, text: text.slice(0, 180) })) }
    }]],
    ['comments/list', [['awemeId', 'limit', 'cursor', 'parentId'], ({ awemeId, limit, cursor, parentId }, signal) => {
      const id = idOf(awemeId)
      const count = limitOf(limit, 50)
      return comments(id, count, signal, cursor, parentId === undefined ? undefined : idOf(parentId))
    }]],
    ['draft/begin', [['sessionId', 'type'], a => drafts.begin(a.sessionId, a.type)]],
    ['draft/status', [['sessionId', 'id'], a => drafts.read(a.sessionId, a.id)]],
    ['reply/preview', [['sessionId', 'awemeId', 'commentId', 'text'], (a, signal) => actions.preview('reply', a, signal)]],
    ['publish/preview', [['sessionId', 'video', 'cover', 'visibility', 'text'], (a, signal) => actions.preview('publish', a, signal)]],
    ['publish/chunk', [['sessionId', 'id', 'part', 'offset', 'bytes'], (a, signal) => actions.stage(a, signal)]],
    ['action/confirm', [['sessionId', 'id', 'step', 'confirmed'], (a, signal) => actions.confirm(a, signal)]],
    ['action/cancel', [['sessionId', 'id'], a => actions.cancel(a)]],
    ['media/url', [['awemeId', 'refresh'], ({ awemeId, refresh }, signal) => library.mediaAddress(awemeId, signal, refresh)]],
    ['media/status', [['awemeId', 'ticket'], ({ awemeId, ticket }) => media.playbackStatus(idOf(awemeId), ticket)]],
    ['watch/prepare', [['sessionId', 'viewId', 'awemeId', 'positionMs'], (a, signal) =>
      library.prepare(a.sessionId, a.viewId, a.awemeId, signal, a.positionMs)]],
    ['history/watch', [['sessionId', 'viewId', 'awemeId', 'positionMs', 'revision'], (a, signal) =>
      library.recordWatch(a.sessionId, a.viewId, a.awemeId, signal, a.positionMs, a.revision)]],
    ['history/resume', [['sessionId', 'viewId'], (a, signal) => library.resume(a.sessionId, a.viewId, signal)]],
    ['sidebar/ack', [['sessionId', 'id'], a => pushes.acknowledge(a.sessionId, a.id)]],
    ['history/list', [['sessionId', 'day', 'limit', 'offset'], a => library.history.query(a.sessionId, a.day, a.limit, a.offset)]],
    ['history/daily', [['sessionId', 'day', 'limit'], a => library.history.query(a.sessionId, a.day ?? localDay(), a.limit)]],
    ['sidebar/updates', [['sessionId', 'after', 'verificationVersion'], async (a, signal) => {
      if (a.verificationVersion != null && (typeof a.verificationVersion !== 'string' || a.verificationVersion.length > 64)) {
        throw new MoyuError('invalid-input', '验证状态版本无效。')
      }
      const changed = a.verificationVersion !== undefined && a.verificationVersion !== verification.version
      const update = await library.pushes.wait(a.sessionId, a.after, signal, changed)
      const queue = pushes.list(a.sessionId)
      return { ...update, ...(queue.length || a.after ? { queue } : {}), verification: verification.status, verificationVersion: verification.version }
    }]],
  ])
  let disposed = false
  return {
    library, withPage, config, drafts,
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
      networkChecks.clear()
      commentPages.clear()
      verification.dispose()
      cli.dispose?.()
      await Promise.all([browser.dispose(), frameBrowser !== browser && frameBrowser.dispose(), direct.dispose(),
        media.dispose(), library.dispose(), actions.dispose()])
    },
  }
}

// Exact routes share DSH's authenticated /api carrier with the Gateway.
// Keep the standard Connection envelope so the Client can use its rpc.call().
export function apply(ctx, config = {}) {
  const host = createHost(config)
  ctx.effect(() => () => host.dispose(), name + ' browser and media')
  ctx.inject(['settings'], scope => scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber)))
  ctx.inject(['tools'], scope => registerTools(scope, host.library, host.config, host.withPage, host.drafts))
  for (const endpoint of host.endpoints) {
    const method = namespace + endpoint
    ctx.connection.fetch.register({
      path: channel + '/' + method, methods: ['POST'], requestBody: 'buffered',
      async fetch(request) {
        if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
          return new Response(null, { status: 415 })
        }
        const maxBytes = endpoint === 'publish/chunk' ? 524288 + 8192 : 8192
        if (Number(request.headers.get('content-length')) > maxBytes) return new Response(null, { status: 413 })
        const raw = await request.text()
        if (Buffer.byteLength(raw) > maxBytes) return new Response(null, { status: 413 })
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
