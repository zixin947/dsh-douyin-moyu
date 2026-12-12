import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import * as plugin from 'dsh-douyin-moyu'
import { BrowserManager } from '../src/host/browser.js'
import { pollPage } from '../src/host/page-data.js'

// Run with a DSH distribution and a separate browser using only ephemeral test data.
test('DSH WebServer and Connection admit the operator, deny unauthenticated RPC and remove the route on disposal', {
  skip: !process.env.MOYU_DSH_PACKAGE_JSON || process.env.MOYU_TEST_CHROME !== '1', timeout: 30_000,
}, async () => {
  const load = createRequire(process.env.MOYU_DSH_PACKAGE_JSON)
  const { Context } = load('@deepseek-ai/cordis')
  const WebServer = load('@deepseek-ai/dsh-host-webserver').default
  const connectionPlugin = load('@deepseek-ai/dsh-client-connection')
  const boot = load('@deepseek-ai/dsh-app-boot')
  const local = createRequire(import.meta.url)
  const metadata = local('dsh-douyin-moyu/package.json')
  const packageDir = dirname(local.resolve('dsh-douyin-moyu/package.json'))
  const [patch] = boot.bundlePatchFiles(metadata.dsh.bundle)
  const [{ insert: [entry] }] = boot.loadOverlayPatches('moyu-test', join(packageDir, patch))
  assert.equal(entry.id, metadata.name)
  const ctx = new Context()
  const dir = await mkdtemp(join(tmpdir(), 'moyu-dsh-'))
  const client = new BrowserManager({ dataDir: join(dir, 'fixture-client') })
  try {
    // Browser admission uses DSH's real auth implementation and in-memory storage.
    const records = new Map()
    ctx.provide('credentials', {
      readRecord: async key => records.get(JSON.stringify(key)),
      async modifyRecord(key, mutate) {
        const id = JSON.stringify(key)
        const next = await mutate(records.get(id))
        records.set(id, next)
        return next
      },
    })
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 }).await()
    await ctx.plugin(connectionPlugin).await()
    ctx.provide('systemPrompt', { tools() {} })
    await ctx.plugin(load('@deepseek-ai/dsh-tools').ToolsService).await()
    await ctx.plugin(load('@deepseek-ai/dsh-tool-executor-native')).await()
    const web = ctx.get('webServer')
    const connection = ctx.get('connection')
    web.register({ kind: 'exact', path: '/', handler(req, res) {
      if (!connection.authorizeIndex(req, res)) return
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<title>Isolated DSH fixture</title>')
    } })
    const owner = ctx.plugin(local(entry.name), { ...entry.config, dataDir: join(dir, 'plugin') })
    await owner.await()
    const registry = ctx.get('tools')
    const toolNames = () => registry.schemas().map(t => t.name).filter(name => name.startsWith('douyin_')).sort()
    assert.deepEqual(toolNames(), ['douyin_draft', 'douyin_feed', 'douyin_history', 'douyin_inspect', 'douyin_interact', 'douyin_push_to_sidebar', 'douyin_search'])
    const denied = await registry.execute({ calls: [{ id: 'fixture-denied', name: 'douyin_interact',
      arguments: JSON.stringify({ awemeId: '81', action: 'like' }) }], signal: new AbortController().signal })
    assert.equal(denied.results[0].result.isError, true)
    assert.match(denied.results[0].result.content[0].text, /interaction-disabled/)
    const origin = 'http://127.0.0.1:' + web.port
    const method = plugin.namespace + 'browser/status'
    const endpoint = plugin.channel + '/' + method
    const options = { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'client-request', rpcId: 'test', method, payload: {} }) }
    assert.equal((await fetch(origin + endpoint, options)).status, 401)
    await client.run((browser, signal) => browser.withPage(async page => {
      await page.navigate(connection.authenticatedUrl(origin), signal)
      assert.ok(await pollPage(page, 'document.title === "Isolated DSH fixture"', signal))
      const reply = await page.evaluate('fetch(' + JSON.stringify(endpoint) + ',' + JSON.stringify(options) + ').then(r => r.json())', signal)
      assert.deepEqual(reply, { type: 'server-response', rpcId: 'test', result: { ok: true, value: { mode: 'stopped' } } })
      await owner.dispose()
      assert.deepEqual(toolNames(), [])
      const status = await page.evaluate('fetch(' + JSON.stringify(endpoint) + ',' + JSON.stringify(options) + ').then(r => r.status)', signal)
      assert.equal(status, 404)
    }, signal))
  } finally {
    await client.dispose()
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
