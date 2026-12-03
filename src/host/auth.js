import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MoyuError } from './errors.js'
import { ORIGIN, pollPage, readPageData } from './page-data.js'

const SELF_PAGE = ORIGIN + '/user/self'
const unknown = () => ({ status: 'unknown', loggedIn: null, user: null })
const loginRequired = () => ({ status: 'login_required', loggedIn: false, user: null })

export async function openLogin(browser, signal) {
  const page = await browser.primaryPage(signal)
  await browser.connection.send('Target.activateTarget', { targetId: page.targetId }, { signal })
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
  if (data?.is_login === false || data?.is_login === 0) return loginRequired()
  if (data?.status_code !== 0) return null
  const user = data.user ?? data.data?.user
  const rawId = user?.sec_uid || user?.uid
  const id = Number.isSafeInteger(rawId) ? String(rawId) : rawId
  if (typeof id !== 'string' || !id || id === '0' || typeof user.nickname !== 'string' || !user.nickname) return null
  return { status: 'authenticated', loggedIn: true, user: { id, nickname: user.nickname } }
}

export async function authStatus(page, signal) {
  try {
    return await readPageData(page, {
      url: SELF_PAGE,
      timeoutMs: 6500,
      matches: url => url.pathname === '/aweme/v1/web/user/profile/self/',
      select: parseSelf,
      afterNavigate: async (target, active) => {
        const visibleLogin = await pollPage(target, `(() => {
          if (location.origin !== 'https://www.douyin.com') return false
          const candidates = document.querySelectorAll('[data-e2e="top-login-button"], [data-e2e="login-button"], [data-e2e="login-modal"]')
          return Array.from(candidates).some(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
        })()`, active, 5000)
        return visibleLogin ? loginRequired() : null
      },
    }, signal)
  } catch (error) {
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
