import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, posix, win32 } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { BrowserPage, CdpConnection } from './cdp.js'
import { disconnected, MoyuError } from './errors.js'

export function dataDirectory(config = {}, env = process.env) {
  const path = config.dataDir || env.DSH_DOUYIN_DATA_DIR ||
    (env.DSH_PROFILE_DIR ? join(env.DSH_PROFILE_DIR, 'data', 'dsh-douyin-moyu') : join(homedir(), '.dsh-douyin-moyu'))
  if (!isAbsolute(path)) throw new MoyuError('invalid-config', 'dataDir 需要使用绝对路径。')
  return path
}

export function executableCandidates(platform, env, home = homedir()) {
  if (platform === 'darwin') {
    const binaries = ['Google Chrome.app/Contents/MacOS/Google Chrome', 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      'Chromium.app/Contents/MacOS/Chromium']
    return ['/Applications', posix.join(home, 'Applications')].flatMap(dir => binaries.map(bin => posix.join(dir, bin)))
  }
  if (platform === 'win32') {
    const dirs = [env.ProgramFiles || env.PROGRAMFILES, env['ProgramFiles(x86)'] || env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean)
    return dirs.flatMap(dir => ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
      .map(bin => win32.join(dir, bin)))
  }
  const dirs = [...new Set([...(env.PATH || '').split(posix.delimiter).filter(posix.isAbsolute), '/usr/local/bin', '/usr/bin', '/snap/bin'])]
  const bins = ['google-chrome', 'google-chrome-stable', 'microsoft-edge', 'microsoft-edge-stable', 'chromium', 'chromium-browser']
  return bins.flatMap(bin => dirs.map(dir => posix.join(dir, bin)))
}

export async function findExecutable(config = {}, env = process.env) {
  const override = config.executablePath || env.DSH_DOUYIN_BROWSER_PATH
  if (override && !isAbsolute(override)) throw new MoyuError('invalid-config', '浏览器可执行文件需要使用绝对路径。')
  for (const path of override ? [override] : executableCandidates(process.platform, env)) {
    try {
      await access(path, constants.X_OK)
      if ((await stat(path)).isFile()) return path
    } catch { /* Try the next installed browser. */ }
  }
  throw new MoyuError('browser-not-found', '找不到可执行的 Chrome 或 Edge。请设置 DSH_DOUYIN_BROWSER_PATH。')
}

async function hasExited(exit, timeoutMs) {
  const controller = new AbortController()
  try {
    return await Promise.race([exit.then(() => true), delay(timeoutMs, false, { signal: controller.signal })])
  } finally {
    controller.abort()
  }
}

// A dead transport cannot complete a page callback. Release its queue slot
// even if the callback is still waiting on a non-CDP promise.
function untilAbort(work, signal) {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve().then(() => { signal.throwIfAborted(); return work() }).then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

export function showBrowserPage(browser, page, signal) {
  return browser.connection.send('Target.activateTarget', { targetId: page.targetId }, { signal })
}

// macOS can acknowledge target creation before the minimize animation has
// finished. Keep the new target on about:blank until Chrome confirms its state.
export async function waitForMinimized(connection, targetId, signal, timeoutMs = 1600) {
  const until = Date.now() + timeoutMs
  let requested = false
  for (;;) {
    signal?.throwIfAborted()
    const { windowId, bounds } = await connection.send('Browser.getWindowForTarget', { targetId }, { signal })
    if (bounds?.windowState === 'minimized') return
    if (Date.now() >= until) throw new MoyuError('browser-background-unavailable', 'Chrome 无法以最小化模式打开后台页面。请更新浏览器后重试。')
    if (!requested && Number.isInteger(windowId) && bounds?.windowState === 'normal') {
      requested = true
      await connection.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } }, { signal })
        .catch(error => { if (error.code !== 'cdp-error') throw error })
    }
    await delay(60, undefined, { signal })
  }
}

class RunningBrowser {
  #closing

  constructor(child, mode, executable, nativeBackground) {
    this.executable = executable
    this.child = child
    this.mode = mode
    this.nativeBackground = nativeBackground
    this.connection = new CdpConnection(child.stdio[4], child.stdio[3])
    this.exit = new Promise(resolve => child.once('close', () => {
      this.connection.close()
      resolve()
    }))
    child.once('exit', () => this.connection.close())
    child.once('error', () => this.connection.close())
  }

  async attach(targetId, signal) {
    const { sessionId } = await this.connection.send('Target.attachToTarget', { targetId, flatten: true }, { signal })
    return new BrowserPage(this.connection, targetId, sessionId)
  }

  async primaryPage(signal) {
    if (this.primary && !this.primary.signal.aborted) return this.primary
    const { targetInfos } = await this.connection.send('Target.getTargets', {}, { signal })
    const blank = targetInfos.find(target => target.type === 'page' && target.url === 'about:blank')
    const { targetId } = blank || await this.connection.send('Target.createTarget', { url: 'about:blank', newWindow: this.nativeBackground })
    try {
      this.primary = await this.attach(targetId, signal)
      return this.primary
    } catch (error) {
      await this.connection.send('Target.closeTarget', { targetId }, { timeoutMs: 2000 }).catch(() => {})
      throw error
    }
  }

  async watch(url, signal) {
    if (!this.watchPage || this.watchPage.signal.aborted) {
      const { targetId } = await this.connection.send('Target.createTarget', { url: 'about:blank', background: false })
      try { this.watchPage = await this.attach(targetId, signal) } catch (error) {
        await this.connection.send('Target.closeTarget', { targetId }).catch(() => {})
        throw error
      }
    }
    await this.watchPage.navigate(url, signal)
    await showBrowserPage(this, this.watchPage, signal)
    return { mode: this.mode }
  }

  async withPage(operation, signal, { decodeVideo = false, activeInHeadless = false } = {}) {
    // Once a target is created we must learn its id even if the caller cancels.
    signal?.throwIfAborted()
    // Keep site reads in an inactive, minimized window on macOS. Wait for that
    // state before navigating, and close the window together with its only tab.
    const background = !(decodeVideo || (activeInHeadless && this.mode === 'headless'))
    const { targetId } = await this.connection.send('Target.createTarget', this.nativeBackground
      ? { url: 'about:blank', newWindow: true, windowState: 'minimized', background: true, focus: false }
      : { url: 'about:blank', background })
    let page
    try {
      if (this.nativeBackground) await waitForMinimized(this.connection, targetId, signal)
      page = await this.attach(targetId, signal)
      return await operation(page)
    } finally {
      try { await this.#closeTarget(targetId) } catch (error) {
        // Do not replay a completed operation, especially a website write.
        // The manager reaps the process once any manual window has been released.
        if (!this.connection.signal.aborted) this.cleanupIssue = error.code || 'browser-busy'
      }
      finally { page?.detach() }
    }
  }

  async #closeTarget(targetId) {
    const signal = this.connection.signal
    await this.connection.send('Target.closeTarget', { targetId }, { timeoutMs: 1500 })
    // Chrome acknowledges the request before closing the window and its target.
    const until = Date.now() + 1500
    do {
      const { targetInfos } = await this.connection.send('Target.getTargets', {}, { timeoutMs: 1000 })
      if (!targetInfos.some(info => info.targetId === targetId)) return
      await delay(40, undefined, { signal })
    } while (Date.now() < until)
    throw new MoyuError('browser-busy', '暂时无法关闭插件浏览器窗口。')
  }

  async #closePage(page) {
    if (!page || page.signal.aborted) return
    await this.#closeTarget(page.targetId)
    page.detach()
  }

  async switchMode(mode) {
    if (!this.nativeBackground || mode === 'headless') return false
    if (mode === 'background') {
      await this.#closePage(this.primary)
      await this.#closePage(this.watchPage)
    }
    this.mode = mode
    return true
  }

  async finishManual(page) {
    if (this.watchPage && !this.watchPage.signal.aborted) {
      await this.#closePage(page)
      return true
    }
    // Keep Chrome's verified session in memory while closing the manual window.
    return this.switchMode('background')
  }

  close() {
    this.#closing ??= this.#stop().catch(error => { this.#closing = undefined; throw error })
    return this.#closing
  }

  async #stop() {
    const wasConnected = !this.connection.signal.aborted
    if (wasConnected) {
      await this.connection.send('Browser.close', {}, { timeoutMs: 1500 }).catch(() => {})
    }
    // Chrome normally closes the pipe before its profile writer and process exit.
    if (!await hasExited(this.exit, wasConnected ? 6000 : 200)) {
      this.child.kill('SIGTERM')
      if (!await hasExited(this.exit, 1500)) {
        this.child.kill('SIGKILL')
        if (!await hasExited(this.exit, 1500)) throw new MoyuError('browser-busy', '请先关闭插件的浏览器窗口。')
      }
    }
    this.connection.close()
  }
}

async function launch(config, mode, signal, backgroundMode, endpoint) {
  const executable = await findExecutable(config)
  const dir = dataDirectory(config)
  const profile = join(dir, 'chrome-profile')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await mkdir(profile, { recursive: true, mode: 0o700 })
  if (!(await lstat(profile)).isDirectory()) throw new MoyuError('invalid-config', '插件 Profile 需要使用独立目录。')
  signal.throwIfAborted()
  const nativeBackground = backgroundMode === 'background' && mode !== 'headless'
  const child = spawn(executable, [
    '--user-data-dir=' + profile, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    ...(endpoint ? ['--proxy-server=' + endpoint, '--disable-quic'] : ['--no-proxy-server']),
    '--disable-background-networking', '--disable-sync', '--disable-session-crashed-bubble',
    ...(mode === 'headless' ? ['--headless=new', '--mute-audio'] : ['--autoplay-policy=document-user-activation-required']),
    nativeBackground ? '--no-startup-window' : 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: mode !== 'headed' })
  const browser = new RunningBrowser(child, mode, executable, nativeBackground)
  try {
    await browser.connection.send('Browser.getVersion', {}, { signal })
    return browser
  } catch (error) {
    await browser.close()
    signal.throwIfAborted()
    throw new MoyuError('browser-start-failed', '浏览器启动失败。请检查路径及插件 Profile 是否正被其他进程使用。', { cause: error })
  }
}

// One owner serializes mode changes, page operations and shutdown on this profile.
export class BrowserManager {
  #queue = Promise.resolve()
  #lifetime = new AbortController()
  #browser
  #shutdown
  #removeListener
  #configuredPath
  #endpoint
  #lastDisconnect = null
  #lastCleanupIssue = null

  constructor(config = {}, launchBrowser = launch, backgroundMode = 'headless', direct) {
    this.config = config
    this.direct = direct
    this.launchBrowser = launchBrowser
    this.backgroundMode = backgroundMode
  }

  get mode() {
    return this.#browser && !this.#browser.connection.signal.aborted ? this.#browser.mode : 'stopped'
  }

  get diagnostics() {
    return { mode: this.mode, activeExecutable: this.mode === 'stopped' ? null : this.#browser.executable ?? null,
      lastDisconnect: this.#lastDisconnect, lastCleanupIssue: this.#lastCleanupIssue }
  }

  #enqueue(work) {
    const job = this.#queue.then(work)
    this.#queue = job.catch(() => {})
    return job
  }

  async #retire(browser) {
    if (!browser || this.#browser !== browser) return
    this.#removeListener?.()
    await browser.close()
    this.#browser = undefined
  }

  async #ensure(mode, signal) {
    const path = this.config.executablePath || process.env.DSH_DOUYIN_BROWSER_PATH || ''
    const endpoint = await this.direct?.endpoint()
    signal.throwIfAborted()
    if (this.#browser?.cleanupIssue) this.#lastCleanupIssue = this.#browser.cleanupIssue
    if (this.#browser && (this.mode === 'stopped' || path !== this.#configuredPath || endpoint !== this.#endpoint ||
        (this.#browser.cleanupIssue && this.mode !== 'headed'))) {
      await this.#retire(this.#browser)
    }
    if (this.#browser && mode && mode !== this.mode && !await this.#browser.switchMode?.(mode)) {
      await this.#retire(this.#browser)
    }
    signal.throwIfAborted()
    if (this.#browser) return this.#browser
    const browser = await this.launchBrowser(this.config, mode ?? this.backgroundMode, signal, this.backgroundMode, endpoint)
    this.#endpoint = endpoint
    this.#browser = browser
    this.#configuredPath = path
    const transport = browser.connection.signal
    const lost = () => {
      this.#lastDisconnect = new Date().toISOString()
      // Also reap an idle Chrome whose debugging pipe died while its PID lives.
      this.#enqueue(() => this.#retire(browser))
    }
    this.#removeListener = () => transport.removeEventListener('abort', lost)
    if (transport.aborted) lost()
    else transport.addEventListener('abort', lost, { once: true })
    return browser
  }

  run(operation, { mode, signal, beforeStart, existing, finishedPage, retryOnDisconnect = false } = {}) {
    const active = signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal
    let started = false
    const queued = this.#enqueue(async () => {
      started = true
      for (let attempt = 0; ; attempt++) {
        active.throwIfAborted()
        beforeStart?.()
        // A confirmation belongs to one live window; never launch or replace a
        // process just to check what happened in that window.
        if (existing && (existing !== this.#browser || existing.connection.signal.aborted)) throw disconnected()
        const browser = existing ?? await this.#ensure(mode, active)
        const transport = browser.connection.signal
        const connected = AbortSignal.any([active, transport])
        let value
        try {
          connected.throwIfAborted()
          const lost = AbortSignal.any([transport, this.#lifetime.signal])
          value = await untilAbort(() => operation(browser, connected), lost)
          connected.throwIfAborted()
        } catch (error) {
          active.throwIfAborted()
          if (!transport.aborted) throw error
          await this.#retire(browser)
          if (existing || !retryOnDisconnect || attempt > 0) throw disconnected()
          continue
        }
        const page = finishedPage?.(value)
        if (page) {
          try {
            if (!await browser.finishManual?.(page)) await this.#retire(browser)
          } catch {
            this.#lastCleanupIssue = 'manual-close'
            throw new MoyuError('browser-busy', '验证已完成，浏览器窗口还未关闭，请重试。')
          }
        }
        if (browser.cleanupIssue) {
          this.#lastCleanupIssue = browser.cleanupIssue
          if (browser.mode !== 'headed') await this.#retire(browser)
        }
        return value
      }
    })
    // A caller cancelled behind a manual-window operation need not wait for
    // that operation. A job already running still owns its cleanup.
    return new Promise((resolve, reject) => {
      const abort = () => { if (!started) reject(active.reason) }
      if (active.aborted) abort()
      else active.addEventListener('abort', abort, { once: true })
      queued.then(resolve, reject).finally(() => active.removeEventListener('abort', abort))
    })
  }

  dispose() {
    this.#lifetime.abort(disconnected())
    this.#shutdown ??= this.#enqueue(() => this.#retire(this.#browser))
    return this.#shutdown
  }
}

export function createFrameBrowser(config) {
  let entry, disposal
  return {
    async run(operation, options) {
      if (disposal) throw disconnected()
      entry ??= mkdtemp(join(tmpdir(), 'moyu-frames-')).then(dir => ({
        dir, manager: new BrowserManager({ dataDir: dir, get executablePath() { return config.executablePath } }),
      })).catch(error => { entry = undefined; throw error })
      const { manager } = await entry
      if (disposal) throw disconnected()
      return manager.run(operation, options)
    },
    dispose() {
      disposal ??= (async () => {
        if (!entry) return
        const { dir, manager } = await entry.catch(() => ({}))
        if (!manager) return
        await manager.dispose()
        await rm(dir, { recursive: true, force: true })
      })()
      return disposal
    },
  }
}
