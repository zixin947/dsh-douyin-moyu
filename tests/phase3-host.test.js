import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { WatchHistory, localDay } from '../src/host/history.js'
import { SidebarPush } from '../src/host/sidebar.js'
import { createLibrary } from '../src/host/library.js'
import { registerTools } from '../src/host/tools.js'
import { parseSearch } from '../src/host/douyin.js'
import { authorizedInteraction } from '../src/host/interaction.js'
import { MoyuError } from '../src/host/errors.js'

const signal = new AbortController().signal
const clip = { id: '81', awemeId: '81', title: '潮汐', desc: '潮汐', author: { nickname: '海边' }, duration: 1000,
  stats: { digg: 12, comment: 3, share: 0 }, watchUrl: 'https://www.douyin.com/video/81', videoUrl: 'private-media-fixture' }
const exec = { signal, callId: 'test', agent: { session: { id: 'mine', requestHeader: () => ({ config: { provider: 'p', model: 'm' } }) } } }
async function directory(t) {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-history-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('history persists one true watch per occurrence, correlates reviews and isolates sessions and days', async t => {
  const dir = await directory(t)
  const time = new Date(2026, 8, 20, 12).getTime()
  const first = new WatchHistory(dir, () => time)
  const second = new WatchHistory(dir, () => time + 86400000)
  const id = randomUUID(), next = randomUUID(), preview = randomUUID()
  try {
    await Promise.all([first.record('mine', id, clip, 'watch'), second.record('mine', id, clip, 'watch')])
    const original = (await first.query('mine')).items[0].watchedAt
    await assert.rejects(first.review('mine', id, '81', '未关联的总结'), { code: 'view-not-found' })
    await first.record('mine', id, clip, 'inspect')
    await first.review('mine', id, '81', '远景记录了潮水。')
    await first.record('mine', preview, clip, 'inspect')
    await second.record('elsewhere', next, clip, 'watch')
    await assert.rejects(first.review('elsewhere', id, '81', '越界'), { code: 'view-not-found' })
    await assert.rejects(first.record('mine', id, { ...clip, awemeId: '82' }, 'watch'), { code: 'view-conflict' })
    const day = await first.query('mine', localDay(original), 1)
    assert.equal(day.totals.watches, 1)
    assert.equal(day.totals.reviews, 1)
    assert.equal(day.items.length, 1)
    const all = await first.query('mine')
    assert.equal(all.items.find(r => r.viewId === preview).watchedAt, null)
    assert.equal(all.items.find(r => r.viewId === id).watchedAt, original)
    assert.equal(JSON.stringify(all).includes(clip.videoUrl), false)
    assert.equal((await second.query('elsewhere')).totals.reviews, 0)
    await assert.rejects(first.query('mine', '2026-02-31'), { code: 'invalid-input' })
  } finally { await first.dispose(); await second.dispose() }
  const reopened = new WatchHistory(dir)
  try {
    assert.equal((await reopened.query('mine')).items.find(r => r.viewId === id).review, '远景记录了潮水。')
    if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'watch-history.sqlite'))).mode & 0o777, 0o600)
  } finally { await reopened.dispose() }
})

test('sidebar push wakes only the addressed session, replays once per cursor, and cancels cleanly', async () => {
  const pushes = new SidebarPush(25)
  const waiting = pushes.wait('mine', null, signal)
  const other = pushes.wait('elsewhere', null, signal)
  const result = pushes.publish('mine', clip, '今天的推荐')
  assert.equal(result.status, 'available')
  assert.equal((await waiting).push.id, result.pushId)
  assert.equal((await pushes.wait('mine', null, signal)).push.clip.awemeId, '81')
  assert.deepEqual(await other, { push: null })
  assert.deepEqual(await pushes.wait('mine', result.pushId, signal), { push: null })
  const cancel = new AbortController()
  const pending = pushes.wait('mine', result.pushId, cancel.signal)
  cancel.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  const unloading = pushes.wait('mine', result.pushId, signal)
  pushes.dispose()
  await assert.rejects(unloading, { name: 'AbortError' })
})

test('official search arrays normalize metadata and exclude unrelated or duplicate entries', () => {
  const aweme = { aweme_id: '81', desc: '潮汐', author: { nickname: '作者' },
    video: { duration: 300 }, statistics: { digg_count: 2 } }
  const input = { status_code: 0, data: [{ aweme_info: aweme }, { user_info: {} }, { aweme_info: aweme }] }
  const rows = parseSearch(input, 3)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].stats.digg, 2)
  assert.equal(rows[0].watchUrl, 'https://www.douyin.com/video/81')
  assert.throws(() => parseSearch({ status_code: 1, data: [] }, 3), { code: 'site-rejected' })
})

test('config off, missing approval, denial and cancellation perform zero external writes; exact one-off approval performs one', async () => {
  const args = { awemeId: '81', action: 'comment', text: '这是一条测试评论' }
  let requests = 0, writes = 0
  const perform = async data => { writes++; assert.deepEqual(data, args); return { status: 'applied' } }
  const approval = outcome => ({ async request(req) {
    requests++
    assert.equal(req.agent, exec.agent)
    assert.equal(req.callId, 'test')
    assert.ok(req.reason.includes('/video/81') && req.reason.includes(args.text))
    return outcome
  } })
  await assert.rejects(authorizedInteraction(args, exec, {}, approval('allowed-once'), perform), { code: 'interaction-disabled' })
  assert.equal(requests, 0)
  await assert.rejects(authorizedInteraction(args, exec, { allowInteractions: true }, undefined, perform), { code: 'approval-unavailable' })
  for (const refusal of ['rejected', 'cancelled', 'unavailable']) {
    await assert.rejects(authorizedInteraction(args, exec, { allowInteractions: true }, approval(refusal), perform), { code: 'interaction-denied' })
  }
  await assert.rejects(authorizedInteraction(args, { ...exec, signal: AbortSignal.abort() }, { allowInteractions: true }, approval('allowed-once'), perform))
  assert.equal(writes, 0)
  assert.deepEqual(await authorizedInteraction(args, exec, { allowInteractions: true }, approval('allowed-once'), perform), { status: 'applied' })
  assert.equal(writes, 1)
})

test('Agent tools expose bounded structured video data, durable image blocks, explicit degradations and scoped recommendations', async t => {
  const dir = await directory(t)
  let failComments = false, failFrames = false, captures = 0, mode = 'image', stores = 0
  const readers = {
    getFeed: async (_p, n) => { assert.equal(n, 2); return { items: [clip] } },
    searchVideos: async (_p, k) => { assert.equal(k, '潮汐'); return { items: [clip] } },
    videoDetail: async () => clip,
    captureFrames: async (_p, _url, n) => {
      captures++
      if (failFrames) throw new MoyuError('frame-unavailable', '暂无画面')
      return Array.from({ length: n }, (_, i) => ({ timeMs: i * 100, mediaType: 'image/jpeg', data: 'ZmFrZQ==' }))
    },
  }
  const readComments = async () => { if (failComments) throw new MoyuError('site-denied', '站点拒绝'); return { items: [{ id: '1', text: '好看', digg: 2 }] } }
  const media = { remember() {}, async address() {}, async framePage() { return 'fixture' } }
  const library = createLibrary({ dir, readers, comments: readComments, media, withPage: (s, fn) => fn({}, s) })
  t.after(() => library.dispose())
  const registered = new Map()
  const store = {
    imageLimits: { mediaTypes: ['image/jpeg'], maxImagesPerMessage: 2, maxImageBytes: 100, maxMessageImageBytes: 300 },
    async saveImages(images) {
      stores++
      return images.map((v, i) => ({ attachmentId: 'frame' + i, mediaType: v.mediaType, bytes: v.data.length, width: 8, height: 8 }))
    },
  }
  const services = { attachments: store, llm: { async resolveModelInfo() { return { inputModalities: [mode] } } } }
  registerTools({ tools: { register: tool => registered.set(tool.name, tool) }, get: key => services[key] }, library, {}, () => assert.fail())
  const call = (name, args) => registered.get('douyin_' + name).execute(args, exec)
  const feed = await call('feed', { limit: 2 })
  assert.equal(feed.items[0].awemeId, '81')
  assert.equal('videoUrl' in feed.items[0], false)
  assert.equal((await call('search', { keyword: '潮汐' })).items[0].author.nickname, '海边')
  const visual = await call('inspect', { awemeId: '81', frames: 3 })
  const blocks = registered.get('douyin_inspect').output.render({}, visual)
  assert.deepEqual(blocks.map(b => b.type), ['text', 'image', 'image'])
  assert.equal(blocks[1].attachment.attachmentId, 'frame0')
  assert.ok(!JSON.stringify(blocks).includes('ZmFrZQ'))
  assert.equal(stores, 1)
  mode = 'text'
  const plain = await call('inspect', { awemeId: '81' })
  assert.deepEqual(plain.frames, [])
  assert.equal(plain.issues[0].code, 'model-no-image')
  assert.equal(captures, 1)
  mode = 'image'; failComments = true; failFrames = true
  const partial = await call('inspect', { awemeId: '81' })
  assert.deepEqual(partial.issues.map(i => i.part), ['comments', 'frames'])
  assert.equal(partial.video.awemeId, '81')
  await call('push_to_sidebar', { awemeId: '81', reason: '看看潮汐' })
  assert.equal((await library.pushes.wait('mine', null, signal)).push.reason, '看看潮汐')
  await assert.rejects(call('interact', { awemeId: '81', action: 'like' }), /interaction-disabled/)
  const view = randomUUID()
  await library.recordWatch('mine', view, '81', signal)
  await library.prepare('mine', view, '81', signal)
  await call('history', { action: 'review', viewId: view, awemeId: '81', summary: '短评' })
  assert.equal((await call('history', { action: 'daily' })).totals.reviews, 1)
  await assert.rejects(call('push_to_sidebar', { awemeId: '81', sessionId: 'elsewhere' }), { code: 'invalid-input' })
})
