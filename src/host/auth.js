import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MoyuError } from './errors.js'
import { showBrowserPage } from './browser.js'
import { ORIGIN, pollPage, readPageData } from './page-data.js'
import { responseChallenge, responseNeedsLogin, SiteChallenge, visibleChallenge } from './verification.js'

const SELF_PAGE = ORIGIN + '/user/self'
const unknown = () => ({ status: 'unknown', loggedIn: null, user: null })
const loginRequired = () => ({ status: 'login_required', loggedIn: false, user: null })

export async function openLogin(browser, signal) {
  const page = await browser.primaryPage(signal)
  await showBrowserPage(browser, page, signal)
  // Reopening the action during QR authentication must not reset the challenge.
  const onSite = await page.evaluate("location.protocol === 'https:' && (location.hostname === 'douyin.com' || location.hostname.endsWith('.douyin.com'))", signal)
  if (!onSite) await page.navigate(SELF_PAGE, signal)
  await pollPage(page, `(() => {
    if (location.origin !== 'https://www.douyin.com') return false
    const visible = selector => Array.from(document.querySelectorAll(selector)).find(el =>
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    if (visible('[data-e2e="login-modal"], [role="dialog"]')) return true
    const login = visible('[data-e2e="top-login-button"]')
    if (!login) return false
    login.click()
    return true
  })()`, signal, 1800)
  return { mode: 'headed' }
}

export function parseSelf(data) {
  if (responseNeedsLogin(data)) return loginRequired()
  if (data?.status_code !== 0) return null
  const user = data.user ?? data.data?.user
  const rawId = user?.sec_uid || user?.uid
  const id = Number.isSafeInteger(rawId) ? String(rawId) : rawId
  if (typeof id !== 'string' || !id || id === '0' || typeof user.nickname !== 'string' || !user.nickname) return null
  return { status: 'authenticated', loggedIn: true, user: { id, nickname: user.nickname } }
}

// A hidden or already hydrated document does not always request its own account.
// Use the same first-party, read-only endpoint that the official page uses.
async function requestSelf(inspect, challenge, needsLogin) {
  if (location.origin !== 'https://www.douyin.com') return {}
  const gate = inspect(true)
  if (gate) return { gate }
  try {
    const r = await fetch('/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383', {
      credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(3500),
    })
    const data = await r.json().catch(() => null)
    const user = data?.user ?? data?.data?.user
    return { http: r.status, challenge: challenge(data), signedOut: needsLogin(data),
      profile: r.ok && data ? { status_code: data.status_code, user: user && {
        uid: user.uid, sec_uid: user.sec_uid, nickname: user.nickname,
      } } : null }
  } catch { return {} }
}

// The browser profile and its private recovery file are managed once per browser
// process. Only the official self response can confirm an account.
export async function authStatus(page, signal, hasSessionTicket = false, onSignedOut) {
  let serverSignedOut = false
  try {
    const result = await readPageData(page, {
      url: SELF_PAGE, timeoutMs: 10000, signInOn401: true,
      matches: url => /^\/aweme\/v1\/web\/user\/profile\/self\/?$/.test(url.pathname),
      select: json => {
        const state = parseSelf(json)
        if (state?.loggedIn === false) serverSignedOut = true
        return state
      },
      afterNavigate: async (target, active) => {
        // A signed-in web shell can render the navigation login button before hydration.
        // With an account ticket, wait for the server or an actual sign-in wall.
        const shell = await pollPage(target, `(() => {
          if (location.origin !== 'https://www.douyin.com' || document.readyState === 'loading') return null
          const gate = (${visibleChallenge})(true)
          if (gate) return gate.kind === 'not-logged-in' ? 'login' : null
          const visible = el => el && el.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
            (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
          const any = selector => [...document.querySelectorAll(selector)].some(visible)
          if (${hasSessionTicket === false} && document.readyState === 'complete' &&
              !any('[data-e2e="user-avatar"],[data-e2e="user-info"]') &&
              any('[data-e2e="top-login-button"],[data-e2e="login-button"]')) return 'login'
          if (${hasSessionTicket === false} && document.readyState !== 'complete') return null
          return 'ready'
        })()`, active, 5000)
        if (shell === 'login') return loginRequired()
        if (!shell) return null
        // Let a natural profile XHR win first. Never navigate a QR or challenge window to probe it.
        await delay(350, undefined, { signal: active })
        const reply = await target.evaluate('(' + requestSelf + ')(' + [visibleChallenge, responseChallenge, responseNeedsLogin].join(',') + ')', active)
        const gate = reply.gate?.kind ?? reply.challenge
        if (gate === 'not-logged-in') return loginRequired()
        if (gate) throw new SiteChallenge(gate, SELF_PAGE, reply.gate?.reason ?? { source: 'response', match: '/aweme/v1/web/user/profile/self/' })
        if (reply.http === 401 || reply.signedOut) { serverSignedOut = true; return loginRequired() }
        return parseSelf(reply.profile)
      },
    }, signal)
    if (serverSignedOut && result.loggedIn === false) await onSignedOut?.()
    return result
  } catch (error) {
    if (error.code === 'not-logged-in') { await onSignedOut?.(); return loginRequired() }
    if (error.code === 'data-unavailable') return unknown()
    throw error
  }
}

// Back up two display preferences. Authentication is persisted by the dedicated
// browser profile. Callers cannot nominate cookie names, domains or paths.
const PREFS = ['dy_swidth', 'dy_sheight']
const FILE = 'preference-cookies.json'
const invalidBackup = () => new MoyuError('invalid-backup', '显示偏好备份格式不正确。')

export function validatePreferences(document) {
  const cookies = document?.cookies
  if (document?.version !== 1 || !Array.isArray(cookies) || cookies.length > PREFS.length) throw invalidBackup()
  const names = new Set()
  return cookies.map(cookie => {
    if (!PREFS.includes(cookie?.name) || names.has(cookie.name) || typeof cookie.value !== 'string' ||
        !/^[1-9]\d{0,4}$/.test(cookie.value) || ![null, 'douyin.com', 'www.douyin.com'].includes(cookie.domain)) {
      throw invalidBackup()
    }
    names.add(cookie.name)
    const clean = { name: cookie.name, value: cookie.value, domain: cookie.domain }
    if (cookie.expires != null) {
      if (!Number.isSafeInteger(cookie.expires) || cookie.expires < 0) throw invalidBackup()
      clean.expires = cookie.expires
    }
    if (cookie.sameSite != null) {
      if (!['lax', 'strict', 'none'].includes(cookie.sameSite)) throw invalidBackup()
      clean.sameSite = cookie.sameSite
    }
    return clean
  })
}

async function preferenceOrigin(page, signal) {
  // A static document on the same origin needs no application or account scripts.
  await page.navigate(ORIGIN + '/robots.txt', signal)
  const ready = await pollPage(page, "location.origin === 'https://www.douyin.com' && !!globalThis.cookieStore", signal)
  if (!ready) throw new MoyuError('preferences-unavailable', '无法在抖音页面访问显示偏好。')
}

export async function exportPreferences(page, dir, signal) {
  await preferenceOrigin(page, signal)
  const cookies = await page.evaluate(`(async () => {
    if (location.origin !== 'https://www.douyin.com') throw Error()
    const rows = []
    for (const name of ${JSON.stringify(PREFS)}) {
      const cookie = await cookieStore.get(name)
      if (cookie && cookie.path === '/' && !cookie.partitioned) {
        rows.push({ name, value: cookie.value, domain: cookie.domain?.replace(/^\\./, '') || null,
          expires: cookie.expires == null ? null : Math.trunc(cookie.expires), sameSite: cookie.sameSite })
      }
    }
    return rows
  })()`, signal)
  const clean = validatePreferences({ version: 1, cookies })
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const temporary = join(dir, FILE + '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, JSON.stringify({ version: 1, cookies: clean }) + '\n', { flag: 'wx', mode: 0o600, signal })
    signal.throwIfAborted()
    await rename(temporary, join(dir, FILE))
  } finally {
    await rm(temporary, { force: true })
  }
  return { count: clean.length }
}

export async function readPreferences(dir) {
  let file
  try {
    file = await open(join(dir, FILE), constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    const info = await file.stat()
    if (!info.isFile() || info.size > 4096) throw invalidBackup()
    return validatePreferences(JSON.parse(await file.readFile('utf8')))
  } catch (error) {
    if (error.code === 'ENOENT') throw new MoyuError('no-backup', '还没有本地显示偏好备份。')
    throw invalidBackup()
  } finally {
    await file?.close()
  }
}

export async function importPreferences(page, dir, signal) {
  const cookies = (await readPreferences(dir)).filter(cookie => cookie.expires == null || cookie.expires > Date.now())
  if (!cookies.length) return { count: 0 }
  await preferenceOrigin(page, signal)
  await page.evaluate(`(async () => {
    if (location.origin !== 'https://www.douyin.com') throw Error()
    for (const { domain, ...preference } of ${JSON.stringify(cookies)}) {
      await cookieStore.set({ ...preference, ...(domain ? { domain } : {}), path: '/' })
    }
  })()`, signal)
  return { count: cookies.length }
}
