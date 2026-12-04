import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MoyuError } from './errors.js'
import { ORIGIN, pollPage } from './page-data.js'

// Back up two numeric display preferences from the dedicated browser.
// Callers cannot nominate cookie names, domains or paths.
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
