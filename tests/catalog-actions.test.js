import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, stat } from 'node:fs/promises'
import { createHost } from '../src/host/index.js'
import { OpenCli } from '../src/host/open-cli.js'
import { listCommand, parseCatalog } from '../src/host/catalog.js'
import { SessionDrafts } from '../src/host/actions.js'
import { registerTools } from '../src/host/tools.js'
import { performInteraction } from '../src/host/interaction.js'
import { MoyuError } from '../src/host/errors.js'

const signal = new AbortController().signal
const sessionId = 'isolated'
const output = data => ({ stdout: JSON.stringify({ ok: true, data }) })
const account = { id: 'fixture-123456', nickname: '小鱼' }
const first = { id: '51', awemeId: '51', title: '海浪', desc: '海浪', author: { nickname: '海' },
  watchUrl: 'https://www.douyin.com/video/51', videoUrl: 'https://v.douyinvod.com/test.mp4', stats: {} }
const comment = { cid: '91', aweme_id: '51', text: '评论', digg_count: 2, user: { nickname: '评论人' } }

test('CLI catalog normalizes large IDs, times, search filters, cursors and empty or refused pages', async () => {
  const calls = []
  const cli = new OpenCli(async (_, args) => {
    calls.push(args)
    return { stdout: '{"ok":true,"data":{"result":{"err_no":0,"data":{"video_list":[' +
      '{"aweme_id":7693440157084634387,"title":"海","author":{"nickname":"作者"}},' +
      '{"aweme_id":7693440157084634387}],"has_more":1,"cursor":42,"search_id":"search-1"}}}}' }
  })
  const opts = { source: 'search', keyword: ' 浪 ', sort: 2, days: 7, limit: 7 }
  const result = await cli.catalog(opts, signal)
  assert.equal(result.items[0].awemeId, '7693440157084634387')
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].author.nickname, '作者')
  await cli.catalog({ ...opts, ...result.next }, signal)
  assert.deepEqual(calls[1], ['search', 'video', '--keyword', '浪', '--count', '7', '--sort-type', '2',
    '--publish-time', '7', '--cursor', '42', '--search-id', 'search-1'])
  for (const source of ['history', 'favorites', 'likes', 'published']) {
    const cursor = '1762215643123456'
    const cards = parseCatalog({ VideoList: [{ VideoId: '51', Title: '测试', Author: { Nickname: '鲸' } }],
      HasMore: true, Cursor: cursor }, { source })
    assert.equal(cards.items[0].title, '测试')
    assert.deepEqual(listCommand({ source, ...cards.next }).slice(-2), ['--max-time', cursor])
  }
  assert.throws(() => listCommand({ ...opts, cursor: 1 }), { code: 'invalid-input' })
  assert.throws(() => listCommand({ ...opts, sort: 9 }), { code: 'invalid-input' })
  assert.throws(() => listCommand({ source: 'other' }), { code: 'invalid-input' })
  assert.throws(() => parseCatalog({ err_no: 31 }, opts), { code: 'cli-rejected' })
  assert.deepEqual(parseCatalog({ video_list: [] }, opts), { items: [] })
  assert.deepEqual(parseCatalog({ VideoIds: ['51', '52', '51'] }, opts).items.map(v => v.awemeId), ['51', '52'])
  assert.equal(parseCatalog({ ItemList: [{ Item: { itemId: '51', title: '潮水' } }] }, opts).items[0].title, '潮水')
})

test('catalog playback resolves only selected IDs and search fallback keeps the filter contract', async t => {
  const direct = { ...first, videoUrl: null }
  const cli = { async catalog(args) {
    if (args.source === 'search') throw new MoyuError('cli-network', '连接未完成')
    return { items: [direct] }
  } }
  let details = 0, searches = 0
  const browser = { run: fn => fn({ withPage: action => action({}) }, signal), dispose() {} }
  const readers = { videoDetail: () => { details++; return first }, searchVideos: () => { searches++; return { items: [first] } } }
  const host = createHost({}, { cli, browser, readers })
  t.after(() => host.dispose())
  assert.equal((await host.handle('catalog/list', { source: 'likes' })).value.items[0].awemeId, '51')
  assert.equal(details, 0)
  assert.equal((await host.handle('media/url', { awemeId: '51' })).ok, true)
  assert.equal(details, 1)
  const query = { source: 'search', keyword: '海' }
  assert.equal((await host.handle('catalog/list', query)).value.source, 'website')
  assert.equal((await host.handle('catalog/list', { ...query, sort: 1 })).error.code, 'moyu/cli-network')
  assert.equal(searches, 1)
})

test('shared CLI reads isolate cancellation and scope caches to account, video, parent and page', async () => {
  const calls = []
  const entered = Promise.withResolvers(), ready = Promise.withResolvers()
  let id = 'a'
  const cli = new OpenCli(async (_, args, active) => {
    if (args[0] === 'auth') return output({ logged_in: true, open_id: id })
    calls.push(args)
    entered.resolve()
    await ready.promise
    active.throwIfAborted()
    return output({ result: { err_no: 0, data: { comments: [comment], cursor: 33, has_more: 1 } } })
  })
  await cli.status(signal)
  const ctl = new AbortController()
  const aborting = cli.comments('51', 32, ctl.signal)
  const continuing = cli.comments('51', 32, signal)
  await entered.promise
  ctl.abort()
  ready.resolve()
  await assert.rejects(aborting, { name: 'AbortError' })
  assert.equal((await continuing).items.length, 1)
  assert.equal((await cli.comments('51', 32, signal)).next, '33')
  assert.equal(calls.length, 1)
  await cli.comments('51', 32, signal, '33')
  await cli.comments('51', 15, signal, '0', '91')
  assert.deepEqual(calls[2], ['comment', 'reply-list', '--video-id', '51', '--comment-id', '91', '--page-size', '15', '--page-token', '0'])
  id = 'b'
  await cli.status(signal)
  await cli.comments('51', 32, signal)
  assert.equal(calls.length, 4)
  await cli.comments('51', 8, signal)
  await cli.comments('51', 30, signal)
  assert.deepEqual(calls.slice(4).map(args => args[args.indexOf('--page-size') + 1]), ['8', '30'])
  cli.dispose()
})

test('a segment includes optional video text and keeps valid frames on partial errors', async t => {
  let offline = false
  const cli = {
    videoText: async () => { if (offline) throw new MoyuError('cli-network', '断线'); return '正文' },
    comments: async (_, size) => {
      assert.equal(size, 32)
      return { items: Array.from({ length: size }, (_, i) => ({ id: String(i), text: '热评' })) }
    },
  }
  const browser = { run: fn => fn({ withPage: action => action({}) }, signal), dispose() {} }
  const readers = { getFeed: () => ({ items: [first] }), captureFrames: async (_, url, count, active, position) => {
    assert.equal(count, 3)
    assert.equal(position, 7500)
    return [{ timeMs: 7500, mediaType: 'image/jpeg', data: '/9j/' }]
  } }
  const host = createHost({}, { browser, frameBrowser: browser, readers, cli })
  t.after(() => host.dispose())
  await host.library.feed(1, signal)
  const inspect = () => host.library.inspect('51', 3, signal, 7500)
  const value = await inspect()
  assert.equal(value.comments.length, 8)
  assert.equal(value.transcript, '正文')
  assert.equal(value.issues[0].code, 'partial')
  offline = true
  const degraded = await inspect()
  assert.equal(degraded.frames.length, 1)
  assert.ok(degraded.issues.some(item => item.code === 'cli-network'))
  await assert.rejects(host.library.inspect('51', 3, signal, -1), { code: 'invalid-input' })
})

test('a draft is delivered only to the requesting session and never executes an account operation', async () => {
  const drafts = new SessionDrafts()
  const { id } = drafts.begin('mine', 'reply')
  const registry = new Map()
  registerTools({ tools: { register: entry => registry.set(entry.name, entry) } }, {}, {}, null, drafts)
  const put = session => registry.get('douyin_draft').execute({ id, text: '草稿' }, { signal, agent: { session: { id: session } } })
  await assert.rejects(put('other'), /action-expired/)
  assert.equal(drafts.read('mine', id).text, null)
  await put('mine')
  assert.equal(drafts.read('mine', id).text, '草稿')
  await assert.rejects(put('mine'), /action-expired/)
  assert.throws(() => drafts.read('other', id), { code: 'action-expired' })
})

test('web account changes invalidate an approved interaction before any click', async () => {
  let clicked = false
  const page = { navigate: async () => {}, evaluate: async code => {
    if (code.includes('user/profile/self')) return { id: 'different', nickname: '另一个账号' }
    if (code.includes('function visibleChallenge')) return null
    if (code.includes('location.origin ===')) return true
    if (code.endsWith(',true)')) clicked = true
    return 'off'
  } }
  await assert.rejects(performInteraction(page, { action: 'like', awemeId: '51' }, signal, () => {}, account), { code: 'account-changed' })
  assert.equal(clicked, false)
})

test('reply preview binds the account and parent, rechecks the live switch and sends at most once', async t => {
  const sent = []
  let enabled = false, who = account
  const cli = { profile: () => who, reply: async (...args) => { sent.push(args); return { status: 'submitted' } } }
  const host = createHost({ allowInteractions: { get: () => enabled } }, { cli })
  t.after(() => host.dispose())
  const preview = () => host.handle('reply/preview', { sessionId, awemeId: '51', commentId: '91', text: '你好' })
  const confirm = (id, input = {}) => host.handle('action/confirm', { sessionId, id, step: 'reply', confirmed: true, ...input })
  assert.equal((await preview()).error.code, 'moyu/interaction-disabled')
  enabled = true
  const one = (await preview()).value
  assert.match(one.account, /小鱼/)
  assert.equal((await confirm(one.id, { sessionId: 'elsewhere' })).ok, false)
  assert.equal((await confirm(one.id, { confirmed: false })).ok, false)
  enabled = false
  assert.equal((await confirm(one.id)).error.code, 'moyu/interaction-disabled')
  enabled = true
  const two = (await preview()).value
  who = { ...account, id: 'other' }
  assert.equal((await confirm(two.id)).error.code, 'moyu/account-changed')
  const three = (await preview()).value
  const receipts = await Promise.all([confirm(three.id), confirm(three.id)])
  assert.equal(receipts.filter(r => r.ok).length, 1)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].slice(0, 3), ['51', '91', '你好'])
})

test('publishing stages only selected content, separates upload from submission and invalidates uncertain outcomes', async t => {
  let enabled = false, uncertain = false, who = account
  const uploads = [], published = []
  const cli = {
    profile: async () => who,
    async upload(path, cover) {
      assert.equal(await readFile(path, 'utf8'), cover ? 'png' : 'mp4')
      uploads.push(path)
      return cover ? 'cover-ref' : 'video-ref'
    },
    async publish(body) {
      published.push(body)
      if (uncertain) throw new Error('timeout')
      return { status: 'submitted', itemId: '51' }
    },
  }
  const host = createHost({ allowPublishing: { get: () => enabled } }, { cli })
  t.after(() => host.dispose())
  const preview = () => host.handle('publish/preview', { sessionId, video: { name: 'sample.mp4', size: 3 },
    cover: { name: 'cover.png', size: 3 }, visibility: 1, text: '确认文案' })
  assert.equal((await preview()).error.code, 'moyu/publishing-disabled')
  enabled = true
  for (const scenario of ['complete', 'timeout', 'switch']) {
    uncertain = scenario === 'timeout'
    const { id } = (await preview()).value
    const chunk = (part, contents, offset = 0) => host.handle('publish/chunk', {
      sessionId, id, part, offset, bytes: Buffer.from(contents).toString('base64'),
    })
    const confirm = step => host.handle('action/confirm', { sessionId, id, step, confirmed: true })
    assert.equal((await confirm('publish')).ok, false)
    assert.equal((await confirm('upload')).ok, false)
    assert.equal((await chunk('video', 'mp4', 1)).ok, false)
    assert.equal((await chunk('video', 'mp4')).value.offset, 3)
    assert.equal((await chunk('cover', 'png')).value.offset, 3)
    assert.equal((await confirm('upload')).value.status, 'uploaded')
    assert.equal((await confirm('upload')).ok, false)
    await assert.rejects(stat(uploads.at(-1)), { code: 'ENOENT' })
    if (scenario === 'switch') {
      who = { ...account, id: 'other' }
      assert.equal((await confirm('publish')).error.code, 'moyu/account-changed')
      who = account
      assert.equal((await confirm('publish')).error.code, 'moyu/action-expired')
      continue
    }
    const outcome = await confirm('publish')
    assert.equal(outcome.ok, !uncertain)
    if (uncertain) assert.equal(outcome.error.code, 'moyu/write-unconfirmed')
    assert.equal((await confirm('publish')).ok, false)
    assert.deepEqual(published.at(-1), { video_id: 'video-ref', custom_cover_image_url: 'cover-ref', private_status: 1, text: '确认文案' })
  }
  assert.equal(published.length, 2)
  assert.equal(uploads.length, 6)
})
