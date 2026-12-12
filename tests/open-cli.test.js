import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHost } from '../src/host/index.js'
import { OpenCli } from '../src/host/open-cli.js'

const account = { logged_in: true, open_id: 'cli-account', credential_status: 'valid' }
const guest = { logged_in: false, credential_status: 'missing', reauthorization_reason: 'credentials_missing' }
const signedIn = { status: 'authenticated', loggedIn: true, user: { id: 'cli-account' } }
const output = data => ({ stdout: JSON.stringify({ ok: true, data }) })
const signal = new AbortController().signal

test('renewal on CLI 1.x uses the remaining read-only command when profile has been retired', async () => {
  let state = { ...guest, credential_status: 'expired' }
  const seen = []
  const cli = new OpenCli(async (_, args) => {
    seen.push(args.join(' '))
    if (args[0] === 'auth') return output(state)
    if (args[0] === 'user') return { stdout: JSON.stringify({ ok: false, data: { err_no: 28001056 }, error: { code: 'API_ERROR' } }) }
    if (args.join(' ') === 'video list --count 1') {
      state = account
      return output({ VideoList: [] })
    }
    assert.fail(args.join(' '))
  })
  assert.deepEqual(await cli.status(signal), signedIn)
  assert.deepEqual(seen, ['auth status', 'user profile', 'video list --count 1', 'auth status'])
  cli.dispose()
})

test('the installed CLI owns QR polling, refresh, and authorization across Host lifetimes', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'moyu-cli-test-'))
  const qr = join(tmpdir(), 'douyin-login-moyu-test-' + process.pid + '.png')
  t.after(async () => { await rm(qr, { force: true }); await rm(cache, { recursive: true, force: true }) })
  await writeFile(qr, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+P9ZsAAAAASUVORK5CYII=', 'base64'),
    { flag: 'wx', mode: 0o600 })
  const expiresAt = Date.now() + 60_000
  const pending = { status: 'pending', qr_image_path: qr, expires_at: new Date(expiresAt).toISOString(), retry_after_seconds: 1 }
  const calls = []
  let credential = guest
  const run = async (_command, args) => {
    const method = args.join(' ')
    calls.push(method)
    if (method === 'auth status') return output(credential)
    if (method === 'auth login --begin') return output(pending)
    if (method === 'auth login --complete') {
      credential = account
      return output({ status: 'success', logged_in: true })
    }
    if (method === 'user profile') {
      credential = account
      return output({ err_no: 0, data: { UserInfo: {} } })
    }
    assert.fail(method)
  }
  const browser = { run: () => assert.fail('CLI authorization must not start a browser'), dispose() {} }
  const host = createHost({ dataDir: cache }, { browser, cli: new OpenCli(run) })
  assert.equal((await host.handle('auth/status')).value.status, 'login_required')
  const started = (await host.handle('auth/login')).value
  assert.equal(started.status, 'pending')
  assert.equal(started.expiresAt, expiresAt)
  assert.match(started.qr, /^data:image\/png;base64,iVBOR/)
  assert.equal(JSON.stringify(started).includes(qr), false)
  assert.deepEqual((await host.handle('auth/login')).value, started)
  assert.deepEqual((await host.handle('auth/complete')).value, started)
  t.mock.method(Date, 'now', () => expiresAt - 30_000)
  assert.deepEqual((await host.handle('auth/complete')).value, { ...signedIn, companionDefault: true })
  assert.deepEqual(calls, ['auth status', 'auth login --begin', 'auth login --complete', 'auth status'])
  await host.dispose()
  const restarted = createHost({ dataDir: cache }, { browser, cli: new OpenCli(run) })
  t.after(() => restarted.dispose())
  assert.deepEqual((await restarted.handle('auth/status')).value, { ...signedIn, companionDefault: true })
  assert.equal(calls.at(-1), 'auth status')
  credential = { ...account, logged_in: false, credential_status: 'expired', reauthorization_reason: 'token_expired' }
  assert.deepEqual((await restarted.handle('auth/status')).value, { ...signedIn, companionDefault: true })
  assert.deepEqual(calls.slice(-3), ['auth status', 'user profile', 'auth status'])
  assert.deepEqual(await readdir(cache), [])
})

test('comment drawer and scrolling comments use the official command with bound string IDs', async t => {
  const id = '7693440157084634387'
  const calls = []
  const cli = new OpenCli(async (_, args) => {
    calls.push(args)
    return { stdout: '{"ok":true,"data":{"result":{"err_no":0,"data":{"comments":[' +
      '{"cid":7710948711530007844,"aweme_id":"7693440157084634387","text":"先显示","digg_count":8,"user":{"open_uid":"uid","nickname":"鱼"}},' +
      '{"cid":"2","aweme_id":"7","text":"别的视频","digg_count":15},' +
      '{"cid":"3","text":"后来","digg_count":1}],"has_more":0}},"http_responses":[]}}' }
  })
  const browser = { run: () => assert.fail('reading CLI comments must not start a browser'), dispose() {} }
  const host = createHost({}, { browser, cli })
  t.after(() => host.dispose())
  const { value: drawer } = await host.handle('comments/list', { awemeId: id, limit: 2 })
  assert.deepEqual(drawer, { items: [
    { id: '7710948711530007844', text: '先显示', author: { id: 'uid', nickname: '鱼' }, digg: 8 },
    { id: '3', text: '后来', author: { id: '', nickname: '' }, digg: 1 },
  ], sort: 'likes_on_page' })
  assert.deepEqual((await host.handle('danmaku/list', { awemeId: id, limit: 2 })).value, {
    source: 'comments', items: drawer.items.map(({ id, text }) => ({ id, text })),
  })
  const argv = ['comment', 'list', '--video-id', id, '--page-size', '2', '--page-token', '0']
  assert.deepEqual(calls, [argv])
})

test('CLI credential and service errors remain distinct from an empty comment page', async () => {
  const noGrant = new OpenCli(async () => output({ ...account, missing_scopes: ['user.video.list.info'] }))
  assert.equal((await noGrant.status(signal)).status, 'login_required')
  const unrelatedScope = new OpenCli(async () => output({ ...account, missing_scopes: ['video.create'] }))
  assert.deepEqual(await unrelatedScope.status(signal), signedIn)
  const authRequired = new OpenCli(async () => ({ failed: true,
    stdout: JSON.stringify({ ok: false, error: { code: 'AUTH_REQUIRED', message: 'private diagnostic' } }) }))
  await assert.rejects(authRequired.comments('27', 10, signal), error =>
    error.code === 'cli-auth-required' && !error.message.includes('private diagnostic'))
  const refused = new OpenCli(async () => output({ result: { err_no: 7 } }))
  await assert.rejects(refused.comments('27', 10, signal), { code: 'cli-comments-unavailable' })
  const empty = new OpenCli(async () => output({ result: { err_no: 0, data: { comments: null, has_more: 0 } } }))
  assert.deepEqual(await empty.comments('27', 10, signal), { items: [], sort: 'likes_on_page' })
})

test('expired credentials distinguish failed refresh, unavailable device, missing grant and confirmed reauthorization', async () => {
  for (const code of ['AUTH_REFRESH_FAILED', 'AUTH_DEVICE_UNAVAILABLE', 'AUTH_SCOPE_INSUFFICIENT', 'AUTH_REQUIRED']) {
    const cli = new OpenCli(async (_, args) => {
      if (args[0] === 'auth') return output({ ...account, logged_in: false, credential_status: 'expired' })
      return { failed: true, stdout: JSON.stringify({ ok: false, error: { code } }) }
    })
    if (code === 'AUTH_REQUIRED') assert.equal((await cli.status(signal)).reason, 'reauthorize')
    else if (code === 'AUTH_SCOPE_INSUFFICIENT') assert.equal((await cli.status(signal)).reason, 'scope-required')
    else await assert.rejects(cli.status(signal), { code: code === 'AUTH_REFRESH_FAILED' ? 'cli-refresh-failed' : 'cli-device-unavailable' })
  }
})

test('the CLI adapter uses exact commands, checks business errors and never retries uncertain submissions', async () => {
  const commands = []
  const cli = new OpenCli(async (_, args) => {
    commands.push(args)
    const routes = {
      'auth status': account, 'user profile': { UserInfo: { Nickname: '海风' } },
      'video text': { result: { err_no: 0, data: { high_quality_text: '解说' } } },
      'comment reply': { result: { err_no: 0, data: { comment: { cid: '1', aweme_id: '27', text: '你好' } } } },
      'video upload': { video_id: 'media' }, 'video upload-image': { image: { image_id: 'image' } },
      'video publish': { data: { item_id: '1234' } },
    }
    return output(routes[args.slice(0, 2).join(' ')])
  })
  assert.deepEqual(await cli.profile(signal), { id: 'cli-account', nickname: '海风' })
  assert.equal(await cli.videoText('27', signal), '解说')
  assert.equal((await cli.reply('27', '91', '你好', signal)).commentId, '1')
  assert.deepEqual(commands.at(-1), ['comment', 'reply', '--video-id', '27', '--comment-id', '91', '--text', '你好', '--yes'])
  assert.equal(await cli.upload('/fixture.mp4', false, signal), 'media')
  assert.equal(await cli.upload('/fixture.png', true, signal), 'image')
  assert.equal((await cli.publish({ video_id: 'media', text: '解说' }, signal)).itemId, '1234')
  const refusal = new OpenCli(async () => output({ result: { err_no: 4, data: { item_id: 'wrong' } } }))
  await assert.rejects(refusal.publish({}, signal), { code: 'cli-rejected' })
  const uncertain = new OpenCli(async () => output({ result: { err_no: 0, data: {} } }))
  await assert.rejects(uncertain.reply('27', '91', '你好', signal), { code: 'write-unconfirmed' })
})
