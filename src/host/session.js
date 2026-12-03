import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ORIGIN } from './verification.js'

const tickets = new Set(['sessionid', 'sessionid_ss'])
const accountCookies = new Set([...tickets, 'sid_guard', 'sid_tt', 'uid_tt', 'uid_tt_ss',
  'sid_ucp_v1', 'ssid_ucp_v1', 'passport_csrf_token', 'passport_csrf_token_default'])
const domains = new Set(['douyin.com', '.douyin.com', 'www.douyin.com', '.www.douyin.com'])
const maxSessionAge = 30 * 86400_000
const hasTicket = rows => rows.some(row => tickets.has(row.name))

function accountRows(rows, savedAt, now) {
  if (!Array.isArray(rows) || rows.length > 1024) return []
  return rows.filter(row => row && accountCookies.has(row.name) && domains.has(row.domain) &&
    row.path === '/' && typeof row.value === 'string' && row.value.length > 0 && row.value.length <= 4096 &&
    !row.partitionKey && !row.partitionKeyOpaque && (row.expires == null || row.expires === -1
      ? now - savedAt <= maxSessionAge : Number.isFinite(row.expires) && row.expires > now / 1000))
    .map(({ name, value, domain, secure, httpOnly, sameSite, expires }) => ({
      name, value, domain, path: '/', secure: !!secure, httpOnly: !!httpOnly,
      ...(['Strict', 'Lax', 'None'].includes(sameSite) ? { sameSite } : {}),
      ...(Number.isFinite(expires) && expires > 0 ? { expires } : {}),
    }))
}

async function liveRows(page, signal) {
  await page.send('Network.enable', {}, signal)
  const { cookies } = await page.send('Network.getCookies', { urls: [ORIGIN + '/'] }, signal)
  if (!Array.isArray(cookies)) throw Error('cookie-read')
  const now = Date.now()
  return accountRows(cookies, now, now)
}

export class LoginSession {
  #prepared = new WeakSet()
  #status = { restore: 'unchecked', backup: 'unchecked' }

  constructor(dir) {
    this.dir = dir
    this.file = join(dir, 'session-cookies.json')
  }

  get status() { return { ...this.#status } }

  async #read() {
    let file
    try {
      file = await open(this.file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > 512 * 1024 || (process.platform !== 'win32' && (stat.mode & 0o077))) throw Error('unsafe file')
      const raw = JSON.parse(await file.readFile('utf8'))
      const now = Date.now()
      if (![1, 2].includes(raw?.version) || !Number.isSafeInteger(raw.savedAt) || raw.savedAt <= 0 || raw.savedAt > now + 60_000) throw Error('invalid file')
      const cookies = accountRows(raw.cookies, raw.savedAt, now)
      if (!hasTicket(cookies)) return null
      return { version: 2, savedAt: raw.savedAt, mode: raw.mode === 'headless' ? 'headless' : 'headed', cookies }
    } catch (error) {
      if (error.code !== 'ENOENT') this.#status.backup = 'unreadable'
      return null
    } finally { await file?.close() }
  }

  async #write(snapshot, signal) {
    const tmp = this.file + '.' + randomUUID() + '.tmp'
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 })
      await writeFile(tmp, JSON.stringify(snapshot) + '\n', { flag: 'wx', mode: 0o600, signal })
      signal?.throwIfAborted()
      await rename(tmp, this.file)
      this.#status.backup = 'saved'
    } catch {
      signal?.throwIfAborted()
      this.#status.backup = 'write-failed'
    } finally { await rm(tmp, { force: true }).catch(() => {}) }
  }

  async startupMode() {
    // Legacy snapshots were taken after a real sign-in but never recorded the window mode.
    const saved = await this.#read()
    if (saved) return saved.mode
    if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return 'headless'
    // Installations predating the backup can still have a signed-in, ordinary Chrome profile.
    for (const db of ['Cookies', join('Network', 'Cookies')]) {
      if (await stat(join(this.dir, 'chrome-profile', 'Default', db)).then(s => s.isFile(), () => false)) return 'headed'
    }
    return 'headless'
  }

  async rememberMode(mode, signal) {
    const saved = await this.#read()
    if (saved && saved.mode !== mode) await this.#write({ ...saved, mode }, signal)
  }

  async prepare(owner, page, signal) {
    if (this.#prepared.has(owner)) return
    this.#prepared.add(owner)
    try {
      if (hasTicket(await liveRows(page, signal))) { this.#status.restore = 'profile'; return }
      const saved = await this.#read()
      if (!saved) { this.#status.restore = 'none'; return }
      const cookies = saved.cookies.map(({ domain, ...cookie }) => domain.startsWith('.') ? { ...cookie, domain } :
        { ...cookie, url: 'https://' + domain + '/' })
      await page.send('Network.setCookies', { cookies }, signal)
      this.#status.restore = hasTicket(await liveRows(page, signal)) ? 'backup' : 'restore-failed'
    } catch {
      this.#prepared.delete(owner)
      signal.throwIfAborted()
      this.#status.restore = 'restore-failed'
    }
  }

  async hasTicket(page, signal) {
    try { return hasTicket(await liveRows(page, signal)) }
    catch { signal.throwIfAborted(); return null }
  }

  async confirmed(page, mode, signal) {
    let cookies
    try { cookies = await liveRows(page, signal) }
    catch { signal.throwIfAborted(); this.#status.backup = 'read-failed'; return }
    if (hasTicket(cookies)) await this.#write({ version: 2, savedAt: Date.now(), mode, cookies }, signal)
  }

  async signedOut() {
    try { await rm(this.file, { force: true }); this.#status.backup = 'signed-out' }
    catch { this.#status.backup = 'write-failed' }
  }
}
