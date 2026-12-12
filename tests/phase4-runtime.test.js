import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import * as plugin from 'dsh-douyin-moyu'
import { BrowserManager } from '../src/host/browser.js'
import { ORIGIN, pollPage, readPageData } from '../src/host/page-data.js'

const chrome = process.env.MOYU_TEST_CHROME === '1'
const runtime = process.env.MOYU_DSH_PACKAGE_JSON

test('the installed DSH settings service writes a real profile patch, updates Host reads in place and reloads the choice', {
  skip: !runtime, timeout: 30_000,
}, async () => {
  const load = createRequire(runtime)
  const { boot, readProfilePatches, initProfile, evaluatePluginCompatibility } = load('@deepseek-ai/dsh-app-boot')
  const manifest = createRequire(import.meta.url)('dsh-douyin-moyu/package.json')
  assert.equal(evaluatePluginCompatibility(manifest), undefined)
  assert.equal(evaluatePluginCompatibility(manifest, {}, '0.1.7-rc.2'), undefined)
  assert.ok(evaluatePluginCompatibility(manifest, {}, '0.3.0'))
  assert.ok(evaluatePluginCompatibility(manifest, {}, '0.0.1'))
  const home = await realpath(await mkdtemp(join(tmpdir(), 'moyu-settings-')))
  const ns = manifest.name, dir = join(home, 'profiles', 'fixture'), bundle = 'moyu-settings-fixture'
  const source = join(dir, 'node_modules', bundle)
  const profile = { home, dir, name: 'fixture', cwd: home, overlays: [], startedBundles: [bundle],
    patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(home, 'package.json') }
  let ctx
  const routes = new Map()
  async function start() {
    ctx = await boot('moyu-fixture', join(dir, 'cordis.yml'), readProfilePatches('moyu-fixture', profile), ctx => {
      ctx.provide('profileContext', profile)
      ctx.provide('appReady', { onReady(fn) { fn(); return () => {} } })
      ctx.provide('connection', { fetch: { register(route) { routes.set(route.path, route) } } })
      Object.assign(ctx.loader.builtins, { editor: load('@deepseek-ai/dsh-config-editor').default,
        settings: load('@deepseek-ai/dsh-settings').default, moyu: plugin })
    })
    await ctx.plugin(load('@deepseek-ai/cordis-plugin-timer').default).await()
    await ctx.plugin(load('@deepseek-ai/dsh-hmr').default, { root: [], ignored: [], debounce: 0 }).await()
    await ctx.hmr.runExclusive(async () => {})
  }
  async function diagnostics() {
    const method = 'douyin-moyu/settings/status', path = '/api/' + method
    const response = await routes.get(path).fetch(new Request('http://localhost' + path, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'client-request', method, rpcId: 'fixture', payload: {} }) }))
    return (await response.json()).result.value
  }
  try {
    initProfile(dir, [bundle])
    await mkdir(source, { recursive: true })
    await writeFile(profile.installAnchor, '{"name":"moyu-dsh-settings-test"}')
    await writeFile(join(source, 'package.json'), JSON.stringify({ name: bundle, version: '1.0.0', dsh: { bundle: { patch: 'cordis.patch.yml' } } }))
    await writeFile(join(source, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: 'config-editor', name: 'cordis:editor' }, { id: 'settings', name: 'cordis:settings' },
      { id: ns, name: 'cordis:moyu', config: { dataDir: join(home, 'private') } },
    ] }]))
    await writeFile(join(dir, 'cordis.yml'), '[]\n')
    await start()
    const describe = () => ctx.settings.describe().find(r => r.ns === ns)
    const settings = ctx.settings, before = describe()
    const owner = [...ctx.loader.entries()].find(e => e.options.id === ns).fiber
    assert.equal(before.autoGenerate, false)
    assert.deepEqual(before.value, { executablePath: '', directDouyin: false, companionDefault: true, allowInteractions: false, allowPublishing: false })
    const route = routes.get('/api/douyin-moyu/settings/status')
    await settings.mutate(ns, [{ op: 'set', path: ['companionDefault'], value: false },
      { op: 'set', path: ['directDouyin'], value: true },
      { op: 'set', path: ['allowInteractions'], value: true }, { op: 'set', path: ['executablePath'], value: process.execPath }], before.revision)
    assert.equal([...ctx.loader.entries()].find(e => e.options.id === ns).fiber, owner)
    assert.equal(routes.get('/api/douyin-moyu/settings/status'), route)
    const effective = await diagnostics()
    assert.equal(effective.mode, 'stopped')
    assert.equal(effective.executable, process.execPath)
    assert.equal(effective.companionDefault, false)
    assert.equal(effective.directDouyin, process.platform === 'darwin')
    assert.equal(effective.allowInteractions, true)
    const saved = await readFile(profile.patchPath, 'utf8')
    assert.match(saved, /companionDefault: false/)
    await assert.rejects(settings.mutate(ns, [{ op: 'set', path: ['companionDefault'], value: true }], before.revision))
    await assert.rejects(settings.mutate(ns, [{ op: 'set', path: ['dataDir'], value: tmpdir() }], describe().revision))
    await assert.rejects(settings.mutate(ns, [{ op: 'set', path: ['executablePath'], value: './relative' }], describe().revision))
    assert.equal(await readFile(profile.patchPath, 'utf8'), saved)
    await ctx.fiber.dispose()
    await start()
    assert.equal((await diagnostics()).companionDefault, false)
    assert.equal((await diagnostics()).directDouyin, process.platform === 'darwin')
    await ctx.settings.mutate(ns, [{ op: 'unset', path: ['allowInteractions'] }], describe().revision)
    assert.equal((await diagnostics()).allowInteractions, false)
  } finally {
    await ctx?.fiber.dispose()
    await rm(home, { recursive: true, force: true })
  }
})

test('private Chromium pipe failure and owned process death are reaped before one replacement serves queued reads', {
  skip: !chrome, timeout: 30_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-reconnect-'))
  const manager = new BrowserManager({ dataDir: dir })
  const pids = []
  const version = async (r, s) => {
    pids.push(r.child.pid)
    return (await r.connection.send('Browser.getVersion', {}, { signal: s })).product
  }
  const gone = pid => { try { process.kill(pid, 0); return false } catch (e) { return e.code === 'ESRCH' } }
  try {
    const first = await manager.run(r => r)
    const pid = first.child.pid
    first.connection.close()
    await first.exit
    assert.ok(gone(pid))
    assert.equal(manager.mode, 'stopped')
    const results = await Promise.all(Array.from({ length: 4 }, () => manager.run(version, { retryOnDisconnect: true })))
    assert.equal(new Set(pids).size, 1)
    for (const result of results) assert.match(result, /Chrome|Chromium|Edge/)
    let calls = 0
    const answer = await manager.run(async (running, active) => {
      if (++calls === 1) {
        running.child.kill('SIGKILL')
        await delay(10_000, undefined, { signal: active })
      }
      return version(running, active)
    }, { retryOnDisconnect: true })
    assert.match(answer, /Chrome|Chromium|Edge/)
    assert.equal(calls, 2)
    assert.equal(new Set(pids).size, 2)
    assert.ok(gone(pids[0]))
    await Promise.all([manager.dispose(), manager.dispose()])
    assert.ok(pids.every(gone))
  } finally { await manager.dispose(); await rm(dir, { recursive: true, force: true }) }
})

test('Chromium recognizes a visible manual challenge that appears after navigation and ignores ordinary page copy', {
  skip: !chrome, timeout: 25_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-verify-dom-'))
  const manager = new BrowserManager({ dataDir: dir })
  try {
    const read = (html, ordinary = false) => manager.run((running, signal) => running.withPage(async page => {
      page.on('Fetch.requestPaused', ({ requestId }) => {
        void page.send('Fetch.fulfillRequest', { requestId, responseCode: 200,
          responseHeaders: [{ name: 'content-type', value: 'text/html;charset=utf-8' }], body: Buffer.from(html).toString('base64') }).catch(() => {})
      })
      await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
      return readPageData(page, {
        url: ORIGIN + '/video/42', matches: () => false, select: () => null, timeoutMs: 7500,
        afterNavigate: ordinary ? (target, active) => pollPage(target,
          'document.querySelector("article")?.textContent && document.querySelector("[hidden]")?.hidden && "ordinary"', active, 5500) : undefined,
      }, signal)
    }, signal))
    const page = '<title>安全验证 - 抖音</title><article>视频标题：安全验证</article><p>评论：请完成安全验证后再试</p><div hidden data-e2e="captcha-dialog">安全验证</div>'
    assert.equal(await read(page, true), 'ordinary')
    await assert.rejects(read(page + '<script>setTimeout(()=>document.querySelector("[hidden]").hidden=false,200)</script>'),
      { code: 'verification-required', kind: 'captcha' })
    await assert.rejects(read('<section role="dialog"><h2>身份验证</h2></section>'),
      { code: 'verification-required', kind: 'login-verification' })
  } finally { await manager.dispose(); await rm(dir, { recursive: true, force: true }) }
})
