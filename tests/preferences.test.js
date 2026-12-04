import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { exportPreferences, importPreferences, readPreferences } from '../src/host/preferences.js'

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
