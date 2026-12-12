import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { BrowserManager } from '../src/host/browser.js'
import { MediaProxy } from '../src/host/proxy.js'
import { captureFrames } from '../src/host/frames.js'
import { registerTools } from '../src/host/tools.js'
import { searchVideos, videoDetail } from '../src/host/douyin.js'
import { performInteraction } from '../src/host/interaction.js'

const chrome = process.env.MOYU_TEST_CHROME === '1'
const clip = { id: '81', awemeId: '81', desc: '潮水', title: '潮水', stats: {}, author: { nickname: '作者' },
  duration: 1000, watchUrl: 'https://www.douyin.com/video/81', videoUrl: 'https://v1.douyinvod.com/fixture.webm' }
const raw = { aweme_id: '81', desc: clip.desc, author: { nickname: '作者' }, video: { duration: 1000 } }

// Use the packaged Session Controller and attachment store. The final consumer
// is an isolated in-memory Agent, so no account or model provider is contacted.
async function confirmImageAdmission(load, ctx, frames) {
  const { SessionController } = load('@deepseek-ai/dsh-api-session-controller')
  const inbox = []
  const agent = { id: 'fixture-session', session: { id: 'fixture-session', header: {}, seq: 0, snapshotEvents: () => [] },
    inbox: { nextTurn: inbox, nextStep: [] }, model: { current: () => ({ provider: 'fixture', model: 'vision' }) },
    followup: message => inbox.push(message) }
  const dependencies = {
    agents: { get: id => id === agent.id ? agent : undefined },
    sessions: { get: id => id === agent.id ? agent.session : undefined },
    fileUploads: { registerAgentResolver: () => () => {}, bindPrompt: () => ({ commit() {}, [Symbol.dispose]() {} }) },
    sessionProjections: { register: () => ({}), onEventChanged() {} },
    typert: { contexts: { configureHost() {} }, resources: { register() {} }, lookups: { configure() {} } },
  }
  for (const key of SessionController.inject) if (!ctx.get(key)) ctx.provide(key, dependencies[key] ?? {})
  const controller = ctx.plugin(SessionController, {})
  await controller.await()
  const content = [{ type: 'text', text: '请点评这一段' },
    ...frames.map(({ data, mediaType }) => ({ type: 'image', mediaType, data }))]
  const receipt = await ctx.get('sessionController').prompt({
    sessionId: agent.id, requestId: crypto.randomUUID(), mode: 'queue', content,
  }, new AbortController().signal)
  assert.equal(receipt.accepted, true)
  assert.equal(inbox.length, 1)
  assert.deepEqual(inbox[0].content.map(p => p.type), ['text', 'image', 'image', 'image'])
  for (const part of inbox[0].content.slice(1)) {
    const { data } = await ctx.get('attachments').readImage(part.attachment)
    assert.ok(data.length > 100)
  }
}

test('Chromium seeks three real frames from a ticket, and the installed native tool runtime emits readable DSH image attachments', {
  skip: !chrome || !process.env.MOYU_DSH_PACKAGE_JSON, timeout: 40_000,
}, async () => {
  const load = createRequire(process.env.MOYU_DSH_PACKAGE_JSON)
  const ctx = new (load('@deepseek-ai/cordis').Context)()
  const bytes = await readFile(new URL('./fixtures/portrait.webm', import.meta.url))
  const dir = await mkdtemp(join(tmpdir(), 'moyu-image-tool-'))
  const browser = new BrowserManager({ dataDir: join(dir, 'browser') })
  let denied = false
  const media = new MediaProxy({ fetchMedia: async (_url, { headers }) => {
    if (denied) return new Response('denied', { status: 403 })
    const start = Number(/^bytes=(\d+)-/.exec(headers.range)?.[1] || 0)
    return new Response(bytes.subarray(start), { status: headers.range ? 206 : 200, headers: {
      'content-type': 'video/webm', 'content-length': String(bytes.length - start), 'accept-ranges': 'bytes',
      ...(headers.range ? { 'content-range': 'bytes ' + start + '-' + (bytes.length - 1) + '/' + bytes.length } : {}),
    } })
  } })
  try {
    media.remember([clip])
    const url = await media.framePage('81')
    const capture = () => browser.run((running, s) => running.withPage(p => captureFrames(p, url, 3, s), s, { decodeVideo: true }))
    const frames = await capture()
    assert.equal(frames.length, 3)
    assert.ok(frames[0].timeMs < frames[1].timeMs && frames[1].timeMs < frames[2].timeMs)
    for (const f of frames) assert.ok(f.data.startsWith('/9j/') && f.data.length < 180000)
    ctx.provide('systemPrompt', { tools() {} })
    ctx.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['text', 'image'] }) })
    await ctx.plugin(load('@deepseek-ai/dsh-tools').ToolsService).await()
    await ctx.plugin(load('@deepseek-ai/dsh-tool-executor-native')).await()
    await ctx.plugin(load('@deepseek-ai/dsh-attachment-local').LocalAttachmentStore, { dshHome: join(dir, 'dsh') }).await()
    const publicVideo = { ...clip }; delete publicVideo.videoUrl
    const library = { inspect: async () => ({ video: publicVideo, comments: [], frames, issues: [] }) }
    const owner = ctx.plugin({ inject: ['tools'], apply: scope => registerTools(scope, library, {}, () => assert.fail()) })
    await owner.await()
    const agent = { ctx, session: { id: 'fixture', requestHeader: () => ({ config: { provider: 'fixture', model: 'vision' } }) } }
    const batch = await ctx.get('tools').execute({ agent, signal: new AbortController().signal, calls: [
      { id: 'image-call', name: 'douyin_inspect', arguments: '{"awemeId":"81","frames":3}' },
    ] })
    const result = batch.results[0].result
    assert.equal(result.isError, false, result.content[0]?.text)
    assert.deepEqual(result.content.map(x => x.type), ['text', 'image', 'image', 'image'])
    for (const part of result.content.slice(1)) {
      const image = await ctx.get('attachments').readImage(part.attachment)
      assert.equal(part.attachment.width, 36)
      assert.equal(part.attachment.height, 64)
      assert.ok(image.data.length > 100)
    }
    await confirmImageAdmission(load, ctx, frames)
    denied = true
    await assert.rejects(capture(), { code: 'media-unavailable' })
  } finally {
    await ctx.fiber.dispose(); await browser.dispose(); await media.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('Chromium search and detail use site navigation; like, favorite and comment operate once in an intercepted fixture', {
  skip: !chrome, timeout: 35_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'moyu-site-actions-'))
  const browser = new BrowserManager({ dataDir: dir })
  let posts = 0
  const term = '海 边'
  const detailHtml = `<button data-e2e="video-player-digg">赞</button><button data-e2e="video-player-collect">藏</button>
    <textarea data-e2e="comment-input"></textarea><button data-e2e="comment-publish">发布</button>
    <script>
      fetch('/aweme/v1/web/aweme/detail/?aweme_id=81');
      document.querySelectorAll('button').forEach(b=>{
        const id=b.dataset.e2e;
        if(id==='comment-publish'){b.onclick=()=>fetch('/aweme/v1/web/comment/publish/',{method:'POST',body:document.querySelector('textarea').value});return}
        b.setAttribute('aria-pressed',localStorage.getItem(id)||'false');
        b.onclick=()=>{const value=String(b.getAttribute('aria-pressed')!=='true');localStorage.setItem(id,value);b.setAttribute('aria-pressed',value)}
      });
    </script>`
  const run = action => browser.run((running, signal) => running.withPage(async page => {
    page.on('Fetch.requestPaused', ({ requestId, request }) => {
      const u = new URL(request.url)
      const paths = new Map([
        ['/video/81', detailHtml],
        ['/search/' + encodeURIComponent(term), '<script>fetch("/aweme/v1/web/search/item/?keyword=' + encodeURIComponent(term) + '")</script>'],
        ['/aweme/v1/web/search/item/', { status_code: 0, data: [{ aweme_info: raw }] }],
        ['/aweme/v1/web/aweme/detail/', { status_code: 0, aweme_detail: raw }],
        ['/aweme/v1/web/comment/publish/', { status_code: 0, comment: { cid: '9', aweme_id: '81', text: request.postData } }],
      ])
      const body = u.origin === 'https://www.douyin.com' && paths.get(u.pathname)
      if (u.pathname.endsWith('/comment/publish/')) posts++
      const json = typeof body === 'object'
      void page.send('Fetch.fulfillRequest', { requestId, responseCode: body ? 200 : 404,
        responseHeaders: [{ name: 'Content-Type', value: (json ? 'application/json' : 'text/html') + ';charset=utf-8' }],
        body: Buffer.from(json ? JSON.stringify(body) : body || '').toString('base64') }).catch(() => {})
    })
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    return action(page, signal)
  }, signal))
  try {
    assert.equal((await run((p, s) => searchVideos(p, term, 1, s))).items[0].awemeId, '81')
    assert.equal((await run((p, s) => videoDetail(p, '81', s))).title, clip.title)
    for (const action of ['like', 'favorite']) {
      const toggle = (p, s) => performInteraction(p, { awemeId: '81', action }, s)
      assert.equal((await run(toggle)).status, 'applied')
      assert.equal((await run(toggle)).status, 'already-applied')
    }
    assert.deepEqual(await run((p, s) => performInteraction(p, { awemeId: '81', action: 'comment', text: '很美' }, s)),
      { status: 'applied', commentId: '9' })
    assert.equal(posts, 1)
  } finally { await browser.dispose(); await rm(dir, { recursive: true, force: true }) }
})
