import { spawn } from 'node:child_process'
import { constants } from 'node:fs'
import { access, lstat, mkdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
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

export async function showBrowserPage(browser, page, signal) {
  if (browser.startedMinimized) {
    const { windowId, bounds } = await browser.connection.send('Browser.getWindowForTarget', { targetId: page.targetId }, { signal })
    if (bounds?.windowState === 'minimized') {
      await browser.connection.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }, { signal })
    }
    browser.startedMinimized = false
  }
  await browser.connection.send('Target.activateTarget', { targetId: page.targetId }, { signal })
}

class RunningBrowser {
  #closing

  constructor(child, mode, executable) {
    this.executable = executable
    this.child = child
    this.mode = mode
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
    const { targetId } = blank || await this.connection.send('Target.createTarget', { url: 'about:blank' }, { signal })
    this.primary = await this.attach(targetId, signal)
    return this.primary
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

  async withPage(operation, signal, { decodeVideo = false, activeInHeadless = false, primaryInWindow = false } = {}) {
    // Once a target is created we must learn its id even if the caller cancels.
    signal?.throwIfAborted()
    if (primaryInWindow && this.mode === 'headed') return operation(await this.primaryPage(signal))
    if (decodeVideo && this.mode !== 'headless') {
      throw new MoyuError('frame-needs-background', '扫码窗口仍然打开。转入后台后可抽取视频画面。')
    }
    // Both media decoding and visibility-gated feeds need a visible document.
    // A headless instance can activate this tab without taking the login window's focus.
    const background = !(decodeVideo || (activeInHeadless && this.mode === 'headless'))
    const { targetId } = await this.connection.send('Target.createTarget', { url: 'about:blank', background })
    let page
    try {
      page = await this.attach(targetId, signal)
      return await operation(page)
    } finally {
      page?.detach()
      await this.connection.send('Target.closeTarget', { targetId }, { timeoutMs: 2000 }).catch(() => {})
    }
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

async function launch(config, mode, signal, resume) {
  const executable = await findExecutable(config)
  const dir = dataDirectory(config)
  const profile = join(dir, 'chrome-profile')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await mkdir(profile, { recursive: true, mode: 0o700 })
  if (!(await lstat(profile)).isDirectory()) throw new MoyuError('invalid-config', '插件 Profile 需要使用独立目录。')
  signal.throwIfAborted()
  const child = spawn(executable, [
    '--user-data-dir=' + profile, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--no-proxy-server', '--disable-background-networking', '--disable-sync', '--disable-session-crashed-bubble',
    ...(resume && mode === 'headed' ? ['--start-minimized'] : []),
    ...(mode === 'headless' ? ['--headless=new', '--mute-audio'] : ['--autoplay-policy=document-user-activation-required']), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: mode === 'headless' })
  const browser = new RunningBrowser(child, mode, executable)
  browser.startedMinimized = resume && mode === 'headed'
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
  #lastDisconnect = null

  constructor(config = {}, launchBrowser = launch, startupMode = () => 'headless') {
    this.config = config
    this.launchBrowser = launchBrowser
    this.startupMode = startupMode
  }

  get mode() {
    return this.#browser && !this.#browser.connection.signal.aborted ? this.#browser.mode : 'stopped'
  }

  get diagnostics() {
    return { mode: this.mode, activeExecutable: this.mode === 'stopped' ? null : this.#browser.executable ?? null,
      lastDisconnect: this.#lastDisconnect }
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
    if (this.#browser && (this.mode === 'stopped' || (mode && mode !== this.mode) || path !== this.#configuredPath)) {
      await this.#retire(this.#browser)
    }
    signal.throwIfAborted()
    if (this.#browser) return this.#browser
    const preferred = mode ?? await this.startupMode()
    const browser = await this.launchBrowser(this.config, preferred, signal, !mode)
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

  run(operation, { mode, signal, beforeStart, existing, retryOnDisconnect = false } = {}) {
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
        try {
          connected.throwIfAborted()
          const lost = AbortSignal.any([transport, this.#lifetime.signal])
          const value = await untilAbort(() => operation(browser, connected), lost)
          connected.throwIfAborted()
          return value
        } catch (error) {
          active.throwIfAborted()
          if (!transport.aborted) throw error
          await this.#retire(browser)
          if (existing || !retryOnDisconnect || attempt > 0) throw disconnected()
        }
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
