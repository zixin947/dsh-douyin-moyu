import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { exportPreferences, importPreferences, readPreferences } from '../src/host/auth.js'
import { LoginSession } from '../src/host/session.js'

function browserPreferences(values = {}) {
  const reads = []
  const writes = []
  const location = { origin: 'about:blank' }
  const cookieStore = {
    async get(name) {
      reads.push(name)
      return Object.hasOwn(values, name) ? { name, value: values[name], domain: '.douyin.com', path: '/' } : null
    },
    async set(cookie) { writes.push(structuredClone(cookie)) },
  }
  return { reads, writes,
    async navigate(url) { location.origin = new URL(url).origin },
    async evaluate(expression) { return structuredClone(await runInNewContext(expression, { location, cookieStore })) },
  }
}

async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-preferences-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('only selected numeric display preferences roundtrip through a private atomic JSON file', async t => {
  const dir = await directory(t)
  const page = browserPreferences({ dy_swidth: '1280', dy_sheight: '720', unrelated: 'ignored' })
  const signal = new AbortController().signal
  assert.deepEqual(await exportPreferences(page, dir, signal), { count: 2 })
  assert.deepEqual(page.reads, ['dy_swidth', 'dy_sheight'])
  const filename = join(dir, 'preference-cookies.json')
  assert.deepEqual(await readdir(dir), ['preference-cookies.json'])
  assert.equal((await readFile(filename, 'utf8')).includes('ignored'), false)
  if (process.platform !== 'win32') assert.equal((await stat(filename)).mode & 0o777, 0o600)
  assert.deepEqual(await importPreferences(page, dir, signal), { count: 2 })
  assert.deepEqual(page.writes, [
    { name: 'dy_swidth', value: '1280', domain: 'douyin.com', path: '/' },
    { name: 'dy_sheight', value: '720', domain: 'douyin.com', path: '/' },
  ])
  await exportPreferences(browserPreferences(), dir, signal)
  assert.deepEqual(await readPreferences(dir), [])
})

test('invalid or missing backups fail before any preference is applied', async t => {
  const dir = await directory(t)
  const page = browserPreferences()
  const signal = new AbortController().signal
  await assert.rejects(importPreferences(page, dir, signal), { code: 'no-backup' })
  const width = { name: 'dy_swidth', value: '1280', domain: null }
  for (const bad of [
    { version: 2, cookies: [] }, { version: 1, cookies: [width, { ...width, name: 'unrelated' }] },
    { version: 1, cookies: [width, width] }, { version: 1, cookies: [{ ...width, domain: 'example.com' }] },
    { version: 1, cookies: [{ ...width, value: 'unexpected' }] },
  ]) {
    await writeFile(join(dir, 'preference-cookies.json'), JSON.stringify(bad))
    await assert.rejects(importPreferences(page, dir, signal), { code: 'invalid-backup' })
  }
  assert.deepEqual(page.writes, [])
})

function cookiePage(rows = []) {
  const calls = [], page = { rows, calls, async send(method, params) {
    calls.push(method)
    if (method === 'Network.getCookies') {
      assert.deepEqual(params.urls, ['https://www.douyin.com/'])
      return { cookies: page.rows }
    }
    if (method === 'Network.setCookies') page.rows = params.cookies.map(c => ({ ...c, domain: c.domain ?? new URL(c.url).hostname }))
    return {}
  } }
  return page
}

const ticket = (name, value, extra = {}) => ({ name, value, domain: '.douyin.com', path: '/', secure: true, httpOnly: true, ...extra })

test('a current Chrome profile wins over legacy backups, including account changes within a running browser', async t => {
  const dir = await directory(t), file = join(dir, 'session-cookies.json')
  const session = new LoginSession(dir), signal = new AbortController().signal, owner = {}
  await writeFile(file, JSON.stringify({ version: 1, savedAt: Date.now(), cookies: [ticket('sessionid', 'older')] }), { mode: 0o600 })
  assert.equal(await session.startupMode(), 'headed')
  const page = cookiePage([ticket('sessionid', 'current', { expires: -1 }), ticket('other', 'excluded')])
  await session.prepare(owner, page, signal)
  assert.deepEqual(page.calls, ['Network.enable', 'Network.getCookies'])
  page.rows[0].value = 'rotated'
  await session.prepare(owner, page, signal)
  await session.confirmed(page, 'headless', signal)
  assert.equal(await session.startupMode(), 'headless')
  let saved = JSON.parse(await readFile(file))
  assert.deepEqual(saved.cookies, [ticket('sessionid', 'rotated')])
  assert.equal(saved.version, 2)
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600)
  await session.rememberMode('headed', signal)
  assert.equal(await new LoginSession(dir).startupMode(), 'headed')
  assert.equal(JSON.parse(await readFile(file)).savedAt, saved.savedAt)
  assert.deepEqual(session.status, { restore: 'profile', backup: 'saved' })
  await session.signedOut()
  await session.prepare(owner, page, signal)
  assert.ok(!page.calls.includes('Network.setCookies'))
  assert.deepEqual(await readdir(dir), [])
})

test('cold recovery sets only unexpired account cookies once, preserving session expiry and host-only scope', async t => {
  const dir = await directory(t), file = join(dir, 'session-cookies.json')
  const now = Date.now(), expires = Math.floor(now / 1000) + 5000
  const rows = [ticket('sessionid', 'ok', { expires, sameSite: 'Lax' }),
    ticket('sessionid_ss', 'host', { domain: 'www.douyin.com', expires: -1 }), ticket('uid_tt', 'expired', { expires: 1 }),
    ticket('uid_tt_ss', 'outside', { domain: '.example.net' }), ticket('sid_guard', 'partitioned', { partitionKey: {} })]
  await writeFile(file, JSON.stringify({ version: 1, savedAt: now, cookies: rows }), { mode: 0o600 })
  const session = new LoginSession(dir), page = cookiePage(), signal = new AbortController().signal, owner = {}
  await session.prepare(owner, page, signal)
  assert.deepEqual(page.calls, ['Network.enable', 'Network.getCookies', 'Network.setCookies', 'Network.enable', 'Network.getCookies'])
  assert.equal(session.status.restore, 'backup')
  assert.deepEqual(page.rows.map(c => c.name), ['sessionid', 'sessionid_ss'])
  assert.equal(page.rows[0].expires, expires)
  assert.equal(page.rows[1].url, 'https://www.douyin.com/')
  assert.equal(page.rows[1].expires, undefined)
  page.rows = []
  await session.prepare(owner, page, signal)
  assert.equal(page.rows.length, 0)
  const bad = { send: async () => { throw Error('deliberate CDP failure') } }
  await session.prepare({}, bad, signal)
  assert.equal(session.status.restore, 'restore-failed')
  await writeFile(file, JSON.stringify({ version: 2, savedAt: now - 31 * 86400_000, cookies: [ticket('sessionid', 'old session')] }))
  await new LoginSession(dir).prepare({}, page, signal)
  assert.equal(page.rows.length, 0)
})
