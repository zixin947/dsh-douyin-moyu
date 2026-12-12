import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const exec = promisify(execFile)
const project = fileURLToPath(new URL('../', import.meta.url))
const manifest = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'))
function npm(args, cwd) {
  // On Windows npm.cmd is a shell shim; invoke the equivalent JS entry directly.
  const cli = process.env.npm_execpath?.endsWith('npm-cli.js') ? process.env.npm_execpath :
    process.platform === 'win32' ? join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null
  // npm 11 exports the parent project's script policy even for npm test.
  // This separate offline consumer runs with all lifecycle scripts disabled.
  const env = { ...process.env }
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'npm_config_allow_scripts') delete env[key]
  const command = ['--ignore-scripts', ...args]
  return cli ? exec(process.execPath, [cli, ...command], { cwd, env }) : exec('npm', command, { cwd, env })
}

test('offline archive contains only release files and cold-installs all Host and Client entries in a clean consumer', {
  timeout: 40_000,
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'moyu-release-'))
  try {
    const { stdout } = await npm(['pack', '--offline', '--json', '--pack-destination', scratch, '--cache', join(scratch, 'pack-cache')], project)
    const [pack] = JSON.parse(stdout)
    assert.equal(pack.version, manifest.version)
    assert.deepEqual(pack.bundled.sort(), ['@deepseek-ai/cosmokit', '@deepseek-ai/schemastery', '@standard-schema/spec'])
    const own = ['LICENSE', 'README.md', 'package.json', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json']
    for (const dir of ['src/host', 'src/client']) {
      for (const file of await readdir(join(project, dir))) if (file.endsWith('.js')) own.push(dir + '/' + file)
    }
    assert.deepEqual(pack.files.map(f => f.path).filter(p => !p.startsWith('node_modules/')).sort(), own.sort())
    assert.equal(pack.files.some(f => /(?:^|\/)(?:tests?|coverage|\.git|chrome-profile|\.env|\.DS_Store)(?:\/|$)|\.sqlite|\.log$|\.tmp$|\.tgz$|preference-cookies\.json/.test(f.path)), false)
    const packed = join(scratch, pack.filename)
    const artifact = process.env.MOYU_TEST_TARBALL || packed
    if (artifact !== packed) assert.deepEqual(await readFile(artifact), await readFile(packed), 'release bytes must match a fresh pack')
    const consumer = join(scratch, 'clean consumer')
    await mkdir(consumer)
    await writeFile(join(consumer, 'package.json'), '{"name":"verify-douyin-package","private":true,"type":"module"}')
    await npm(['install', '--offline', '--no-audit', '--no-fund', '--cache', join(scratch, 'empty-cache'),
      artifact], consumer)
    await exec(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      import { createRequire } from 'node:module'
      import { readFile } from 'node:fs/promises'
      import { join, dirname } from 'node:path'
      import { pathToFileURL } from 'node:url'
      import * as plugin from 'dsh-douyin-moyu'
      const load = createRequire(import.meta.url)
      const manifest = load('dsh-douyin-moyu/package.json')
      assert.equal(load('dsh-douyin-moyu/locale/zh.json').meta.title, '抖音摸鱼')
      assert.equal(load('dsh-douyin-moyu/locale/en.json').meta.title, 'Douyin Moyu')
      const host = plugin.createHost({ dataDir: join(process.cwd(), 'profile') })
      assert.equal((await host.handle('browser/status')).value.mode, 'stopped')
      assert.equal(host.config.allowInteractions, false)
      await host.dispose()
      const entry = new URL(import.meta.resolve('dsh-douyin-moyu/client'))
      const chunks = new Map()
      const window = { __ModuleLoader__: { load: spec => chunks.set(spec.chunk || 'entry', spec) } }
      const loadChunk = async name => new Function('window', 'document', await readFile(new URL(name, entry), 'utf8'))(window, {documentElement:{lang:'zh'}})
      await loadChunk('index.js')
      const requireClient = id => { assert.equal(id, 'react'); return {} }
      requireClient.async = async name => { await loadChunk(name); return chunks.get(name.slice(2)).factory(requireClient) }
      const seats = []
      const client = chunks.get('entry').factory(requireClient)
      await client.apply({ effect: fn => fn(), inject() {}, locale: { bind: () => s => s, register() {} },
        shortcuts: { register() {}, catalog: {} }, connection: {}, sidebarRightTabs: { register() {} },
        slots: { inject: (_seat, fn) => fn(), register: row => seats.push(row.name) } })
      assert.ok(seats.includes('plugins.row.config') && seats.includes('sidebar.right.pane.tab'))
      assert.equal(chunks.size, 7)
      if (process.env.MOYU_DSH_PACKAGE_JSON) {
        const dsh = createRequire(process.env.MOYU_DSH_PACKAGE_JSON)
        const boot = dsh('@deepseek-ai/dsh-app-boot')
        assert.equal(boot.evaluatePluginCompatibility(manifest), undefined)
        const meta = boot.readPluginMeta(manifest.name, pathToFileURL(join(process.cwd(), 'index.mjs')).href)
        assert.equal(meta.error, undefined)
        assert.equal(meta.title.zh, '抖音摸鱼')
        assert.match(meta.icon, /^data:image\\/svg\\+xml;base64,/)
        const [patch] = boot.bundlePatchFiles(manifest.dsh.bundle)
        const dir = dirname(load.resolve('dsh-douyin-moyu/package.json'))
        const [{insert:[row]}] = boot.loadOverlayPatches('moyu-release', join(dir, patch))
        const ctx = new (dsh('@deepseek-ai/cordis').Context)()
        try {
          const routes = []
          ctx.provide('connection', { fetch: { register: route => routes.push(route.path) } })
          await ctx.plugin(load(row.name), row.config).await()
          assert.ok(routes.includes('/api/douyin-moyu/browser/verify'))
        } finally { await ctx.fiber.dispose() }
      }
    `], { cwd: consumer })
  } finally { await rm(scratch, { recursive: true, force: true }) }
})
