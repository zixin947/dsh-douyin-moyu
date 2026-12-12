import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { MoyuError } from './errors.js'
import { showBrowserPage } from './browser.js'

export const ORIGIN = 'https://www.douyin.com'
const kinds = ['captcha', 'login-verification']

// Examine site status fields only. Captions and comments frequently mention
// verification and are never evidence of a blocked request.
export function responseChallenge(json) {
  const message = json?.status_msg ?? json?.status_message ?? json?.message
  if (typeof message === 'string') {
    const status = message.trim().slice(0, 150)
    if (/^(?:请(?:先)?(?:完成|进行|通过))?(?:登录验证|身份验证|短信验证)(?:后(?:再试|继续))?[。！!]?$/u.test(status) ||
        /^login verification required[.!]?$/i.test(status)) return 'login-verification'
    if (/^(?:操作频繁[，,]\s*)?请(?:拖动滑块完成验证|完成安全验证后继续访问)[。！!]?$/u.test(status)) return 'captcha'
    if (/^(?:请(?:先)?(?:完成|进行|通过))?(?:安全验证|滑块验证|验证码验证|人机验证)(?:后(?:再试|继续))?[。！!]?$/u.test(status) ||
        /^(?:captcha|security verification|verification) required[.!]?$/i.test(status)) return 'captcha'
  }
  if (json?.verify_required === true || json?.need_verify === true) {
    return json.verify_type === 'login' ? 'login-verification' : 'captcha'
  }
  return null
}

export function responseNeedsLogin(json) {
  const message = json?.status_msg ?? json?.status_message ?? json?.message
  if (typeof message === 'string' && /^(?:请(?:先|重新)?登录(?:后(?:再试|继续|查看推荐))?|(?:用户|账号)?未登录|登录已过期|not logged in|login required|sign[- ]in required)[。！.!]?$/i.test(message.trim())) return true
  if (json?.need_login === true || json?.login_required === true) return true
  const rows = json?.aweme_list ?? json?.awemeList ?? json?.data?.aweme_list ?? json?.data?.awemeList ?? json?.data
  return (json?.is_login === false || json?.is_login === 0) && !(Array.isArray(rows) && rows.length)
}

// Runs in the official page. Return a short, fixed piece of evidence, never
// the page body, challenge parameters or an account identifier.
export function visibleChallenge(includeSignIn = false) {
  if (location.protocol !== 'https:' || !(location.hostname === 'douyin.com' || location.hostname.endsWith('.douyin.com'))) return null
  function visible(el) {
    if (!el || el.closest('[hidden],[inert],[aria-hidden="true"],script,style,template,noscript')) return false
    const r = el.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight)) return false
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, contentVisibilityAuto: true })
    }
    for (let parent = el; parent; parent = parent.parentElement) {
      const css = getComputedStyle(parent)
      if (css.display === 'none' || css.visibility !== 'visible' || css.opacity === '0' || css.contentVisibility === 'hidden') return false
    }
    return true
  }
  const any = (selector, root = document) => Array.from(root.querySelectorAll(selector)).some(visible)
  const success = /^(?:(?:安全|身份)?验证(?:已)?(?:通过|成功|完成)|verification (?:successful|complete[d]?|passed))[！!。. ]*$/i
  const instruction = /^(?:请(?:先)?(?:拖动|移动|输入|选择|完成|进行)|拖动滑块|向右滑动|drag (?:the )?slider|enter (?:the )?code)/i
  const names = {
    'login-verification': /^(?:登录验证|身份验证|短信验证|Login verification)$/i,
    captcha: /^(?:抖音安全验证|安全验证|滑块验证|人机验证|验证码验证|验证码中间页|请完成安全验证|Security verification|Captcha)$/i,
  }
  const kindOf = label => Object.keys(names).find(kind => names[kind].test(label))
  const hit = (kind, source, match) => ({ kind, reason: { source, match } })
  // innerText alone includes transparent descendants. Restrict inspection to
  // the verification widget (or its heading), and count only rendered text.
  function textParts(root) {
    const parts = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let i = 0; i < 80 && walker.nextNode(); i++) {
      const node = walker.currentNode
      const label = node.textContent.trim().slice(0, 120)
      if (label && visible(node.parentElement)) parts.push(label)
    }
    return parts
  }
  function liveFrame(el) {
    if (!visible(el)) return false
    const src = el.getAttribute('src')?.trim()
    if (src && /^https?:$/.test(URL.parse(src, location.href)?.protocol || '')) return true
    // Some widgets mount into about:blank, others leave an empty iframe behind.
    const doc = el.contentDocument
    return !!doc?.body?.querySelector('input:not([type="hidden"]),canvas,[role="slider"],img,button')
  }
  const widget = root => any('canvas,input:not([type="hidden"]),[role="slider"]', root) || [...root.querySelectorAll('iframe')].some(liveFrame)
  const illustration = 'img[alt*="验证"],img[role="button"],svg[aria-label*="验证"]'
  const successText = parts => parts.some(label => success.test(label)) && !parts.some(label => instruction.test(label))
  const complete = root => successText(textParts(root)) && !widget(root)
  const markers = [
    ['login-verification', '[data-e2e="login-verification"]'], ['login-verification', '[data-e2e="sms-verification"]'],
    ['captcha', '[data-e2e="captcha-dialog"]'], ['captcha', '[data-e2e="captcha-verify"]'],
    ['captcha', '#captcha-verify-container'], ['captcha', '#captcha_container'],
    ['captcha', 'iframe[title="安全验证"]'], ['captcha', 'iframe[title="滑块验证"]'],
  ]
  let completed = false
  for (const [kind, selector] of markers) {
    for (const el of document.querySelectorAll(selector)) {
      if ((el.matches('iframe') && liveFrame(el)) || widget(el)) return hit(kind, 'element', selector)
      const parts = textParts(el)
      if (successText(parts)) completed = true
      else if (parts.length || any(illustration, el)) return hit(kind, 'element', selector)
    }
  }
  const loginTitle = /^(?:登录|请先登录|登录抖音|抖音登录|扫码登录|登录后(?:查看推荐|看更多推荐|看更多视频|观看)|Sign in to Douyin)$/i
  let signIn = false
  for (const dialog of document.querySelectorAll('[role="dialog"],[aria-modal="true"]')) {
    if (!visible(dialog) || (!textParts(dialog).length && !widget(dialog) && !any(illustration, dialog))) continue
    if (complete(dialog)) { completed = true; continue }
    const labels = [dialog.getAttribute('aria-label') || '']
    for (const heading of dialog.querySelectorAll('h1,h2,h3,[role="heading"]')) labels.push(...textParts(heading))
    for (const label of labels) {
      const kind = kindOf(label)
      if (kind) return hit(kind, 'element', label)
      if (loginTitle.test(label)) signIn = true
    }
  }
  const route = /^\/(captcha|verifycenter)(?:\/|$)/i.exec(location.pathname)
  const title = document.title.replace(/\s*[-|·]\s*抖音\s*$/, '').trim()
  const titleKind = kindOf(title)
  if (!completed && (route || titleKind)) {
    completed = Array.from(document.querySelectorAll('[role="status"],[role="alert"],h1,h2,h3,[data-e2e="verify-success"],[data-e2e="captcha-success"]'))
      .some(el => visible(el) && complete(el))
  }
  if (route && !completed && document.body && !widget(document.body)) {
    const parts = textParts(document.body)
    // A simple success landing sometimes retains the /verifycenter/ route.
    completed = successText(parts) && parts.every(label => success.test(label) || kindOf(label) ||
      /^(?:返回(?:抖音)?|继续|关闭|确定|返回上一页|continue|back|close)$/i.test(label))
  }
  if (route && !completed) return hit('captcha', 'url', '/' + route[1].toLowerCase() + '/')
  const content = 'video,article,[data-e2e="feed-active-video"],main a[href*="/video/"],main a[href*="modal_id="]'
  if (titleKind && !completed && !any(content)) return hit(titleKind, 'title', title)
  if (includeSignIn && (signIn || /^\/(?:passport\/)?login(?:\/|$)/i.test(location.pathname) ||
      (loginTitle.test(title) && !any(content)) || any('[data-e2e="login-modal"],[data-e2e="login-dialog"],[role="dialog"][aria-label="登录"]'))) {
    return { kind: 'not-logged-in' }
  }
  return null
}

export async function pageChallenge(page, signal) {
  const value = await page.evaluate('(' + visibleChallenge + ')()', signal)
  return kinds.includes(value?.kind) ? value : null
}

function verificationDocument(inspect) {
  const official = location.protocol === 'https:' && (location.hostname === 'douyin.com' || location.hostname.endsWith('.douyin.com'))
  return { official, ready: document.readyState !== 'loading', gate: official ? inspect() : null }
}

// A user can click Done during the success animation or cross-document redirect.
async function inspectAfterConfirmation(page, signal) {
  let state, clearSamples = 0
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await delay(180, undefined, { signal })
    try {
      state = await page.evaluate('(' + verificationDocument + ')(' + visibleChallenge + ')', signal)
      clearSamples = state?.official && state.ready && !state.gate ? clearSamples + 1 : 0
      if (clearSamples === 2) return state
    } catch (error) {
      if (!['cdp-error', 'page-error'].includes(error.code)) throw error
      state = undefined
      clearSamples = 0
    }
  }
  return clearSamples === 1 ? { ...state, ready: false } : state
}

function officialPage(raw) {
  const url = URL.parse(raw)
  if (url?.origin !== ORIGIN || url.username || url.password || url.hash) return null
  if (url.pathname === '/' && ['', '?recommend=1'].includes(url.search)) return url.href
  if (!url.search && (url.pathname === '/user/self' || /^\/video\/\d{1,24}$/.test(url.pathname))) return url.href
  return /^\/search\/[^/]+$/.test(url.pathname) && url.search === '?type=video' ? url.href : null
}

export class SiteChallenge extends MoyuError {
  constructor(kind, url, reason) {
    super('verification-required', '请在插件的浏览器窗口中手动完成抖音验证。')
    this.kind = kind
    this.pageUrl = officialPage(url)
    this.reason = reason ?? { source: 'page' }
  }
}

export class Verification {
  #pending
  #version = randomUUID()

  constructor(onChange = () => {}) { this.onChange = onChange }
  get version() { return this.#version }
  get status() {
    const p = this.#pending
    return p ? { id: p.id, kind: p.kind, opened: !!p.window && !p.window.signal.aborted,
      reason: p.reason, windowIssue: p.windowIssue, version: this.version } : null
  }
  #changed() {
    this.#version = randomUUID()
    this.onChange()
  }

  #rememberWindow(record, running, page) {
    record.unwatch?.()
    const observer = new AbortController()
    record.browser = running
    record.window = page
    record.windowIssue = undefined
    record.openedOnce = true
    const closed = () => {
      observer.abort()
      record.windowIssue = 'closed'
      record.unwatch = null
      record.window = null
      record.browser = null
      if (this.#pending === record && !record.closing) this.#changed()
    }
    page.signal.addEventListener('abort', closed, { once: true })
    record.unwatch = () => {
      observer.abort()
      page.signal.removeEventListener('abort', closed)
    }
    return observer.signal
  }

  capture(error) {
    if (!(error instanceof SiteChallenge) || !error.pageUrl || !kinds.includes(error.kind)) throw error
    if (!this.#pending) {
      this.#pending = { id: randomUUID(), kind: error.kind, reason: error.reason, url: error.pageUrl,
        needsServerRead: error.reason?.source === 'response' }
      this.#changed()
    }
    this.guard()
  }

  guard() {
    if (this.#pending) throw new MoyuError('verification-required', '请在插件的浏览器窗口中手动完成抖音验证。', { details: this.status })
  }

  #match(id) {
    if (!this.#pending || this.#pending.id !== id) {
      throw new MoyuError('verification-changed', '验证状态已经变化，请重新检查。', { details: this.status ?? { version: this.version } })
    }
    return this.#pending
  }

  open(browser, id, signal) {
    this.#match(id)
    return browser.run(async (running, active) => {
      const p = this.#match(id)
      const page = await running.primaryPage(active)
      if (p.window !== page) await page.navigate(p.url, active)
      await showBrowserPage(running, page, active)
      if (p.window !== page) {
        const observing = this.#rememberWindow(p, running, page)
        this.#changed()
        void this.#observe(browser, p, page, observing)
      }
      return this.status
    }, { mode: 'headed', signal, beforeStart: () => this.#match(id) })
  }

  async #observe(browser, record, page, observing) {
    while (!observing.aborted) {
      await delay(3000, undefined, { signal: observing }).catch(() => {})
      if (observing.aborted) return
      await this.finish(browser, record.id, page.signal, true).catch(() => {})
    }
  }

  async finish(browser, id, signal, automatic = false) {
    const record = this.#match(id)
    const requireWindow = () => {
      this.#match(id)
      if (!record.openedOnce) throw new MoyuError('verification-not-open', '请先打开官网窗口完成人工验证。')
      if (!record.window || record.window.signal.aborted) {
        throw new MoyuError('verification-window-closed', '验证窗口已关闭，请重新打开官网窗口后继续。', { details: this.status })
      }
    }
    requireWindow()
    try {
      const page = record.window
      const confirmed = await browser.run(async (_, active) => {
        const state = await inspectAfterConfirmation(page, active)
        active.throwIfAborted()
        requireWindow()
        if (state?.gate) {
          record.observedGate = true
          if (record.kind !== state.gate.kind || record.reason?.source !== state.gate.reason?.source ||
              record.reason?.match !== state.gate.reason?.match) {
            record.kind = state.gate.kind
            record.reason = state.gate.reason
            this.#changed()
          }
          this.guard()
        }
        if (!state?.official || !state.ready) {
          if (state?.ready && !state.official) {
            record.unwatch?.()
            record.unwatch = null
            record.window = null
            record.browser = null
            record.windowIssue = 'left-site'
            this.#changed()
          }
          throw new MoyuError('verification-page-unavailable', '请回到验证窗口中的抖音页面，待页面加载完成后再继续。', { details: this.status })
        }
        // A server-only gate may leave an otherwise ordinary page on screen.
        // Keep that window open until the user confirms it if no challenge was seen there.
        if (automatic && record.needsServerRead && !record.observedGate) return false
        record.closing = true
        return true
      }, { existing: record.browser, signal, beforeStart: requireWindow, finishedPage: done => done && page })
      if (!confirmed) return null
      this.#match(id)
      record.unwatch?.()
      this.#pending = undefined
      this.#changed()
      return { mode: browser.mode, verificationVersion: this.version }
    } catch (error) {
      record.closing = false
      if (error.code === 'browser-busy' && this.#pending === record) {
        record.windowIssue = 'close-failed'
        this.#changed()
        throw new MoyuError(error.code, error.message, { details: this.status })
      }
      signal?.throwIfAborted()
      if (error.code === 'browser-disconnected' || error.name === 'AbortError') requireWindow()
      throw error
    }
  }

  dispose() {
    this.#pending?.unwatch?.()
    this.#pending = undefined
  }
}
