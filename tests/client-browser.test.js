import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { BrowserManager } from '../src/host/browser.js'
import { pollPage } from '../src/host/page-data.js'

async function fixtureWeb(load) {
  const core = '@deepseek-ai/dsh-client-modules'
  const fixture = 'moyu-test-services'
  const plugin = 'dsh-douyin-moyu'
  const shortcuts = '@deepseek-ai/dsh-client-shortcuts'
  const frontend = join(dirname(load.resolve('@deepseek-ai/dsh-web-frontend/package.json')), 'dist')
  const files = new Map()
  const entries = [core, fixture, shortcuts, plugin].map(id => ({ id, url: '/plugins/??' + id + '/client.js&rev=test', rev: 'test' }))
  const graph = { rev: 'test', entries, batches: entries.map((row, i) => ({ url: row.url, rev: 'test',
    phase: i === 0 ? 'bootstrap' : 'application', entries: [row.id] })) }
  const injections = load(core).bootInjections(graph).map(row => {
    if (row.kind === 'script') return '<script>' + row.text + '</script>'
    if (row.kind === 'script-src') return '<script src="' + row.src + '"></script>'
    if (row.kind === 'global') return '<script>window[' + JSON.stringify(row.name) + ']=' + JSON.stringify(row.value) + '</script>'
    return ''
  }).join('')
  const html = await readFile(join(frontend, 'index.html'), 'utf8')
  files.set('/', ['text/html', html.replace('<head>', '<head>' + injections)])
  for (const asset of html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+\.(js|css))"/g)) {
    files.set('/' + asset[1], [asset[2] === 'js' ? 'text/javascript' : 'text/css', await readFile(join(frontend, asset[1]))])
  }
  const fromTest = path => readFile(new URL(path, import.meta.url))
  for (const [i, data] of [await readFile(load.resolve(core + '/client')), await fromTest('./fixtures/client-services.js'),
    await readFile(load.resolve(shortcuts + '/client')), await fromTest('../src/client/index.js')].entries()) files.set(entries[i].url, ['text/javascript', data])
  for (const chunk of ['client.model.js', 'client.ui.js', 'client.player.js', 'client.settings.js', 'client.library.js', 'client.actions.js']) {
    files.set('/plugins/' + plugin + '/' + chunk + '?rev=test', ['text/javascript', await fromTest('../src/client/' + chunk)])
  }
  const video = await fromTest('./fixtures/portrait.webm')
  return createServer((req, res) => {
    if (/^\/media\/a+11$/.test(req.url)) {
      const start = Number(/^bytes=(\d+)-/.exec(req.headers.range || '')?.[1] || 0)
      if (start >= video.length) { res.writeHead(416); return res.end() }
      const partial = !!req.headers.range
      res.writeHead(partial ? 206 : 200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': video.length - start,
        ...(partial ? { 'content-range': 'bytes ' + start + '-' + (video.length - 1) + '/' + video.length } : {}) })
      return res.end(video.subarray(start))
    }
    const file = files.get(req.url)
    res.writeHead(file ? 200 : 404, { 'content-type': file?.[0] || 'text/plain' })
    res.end(file?.[1])
  })
}

test('packaged DSH Web kernel loads the Client chunks and real Chrome plays, pauses, hides and falls back', {
  skip: !process.env.MOYU_DSH_PACKAGE_JSON || process.env.MOYU_TEST_CHROME !== '1', timeout: 45_000,
}, async () => {
  const load = createRequire(process.env.MOYU_DSH_PACKAGE_JSON)
  const server = await fixtureWeb(load)
  const dir = await mkdtemp(join(tmpdir(), 'moyu-client-e2e-'))
  const browser = new BrowserManager({ dataDir: dir })
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    await browser.run((running, signal) => running.withPage(async page => {
      await running.connection.send('Target.activateTarget', { targetId: page.targetId }, { signal })
      await page.navigate('http://127.0.0.1:' + server.address().port, signal)
      const evaluate = code => page.evaluate(code, signal)
      const until = async code => {
        if (!await pollPage(page, code, signal, 4500)) {
          assert.fail('Expected ' + code + '; visible text: ' + (await evaluate('document.body.innerText')).slice(0, 1000))
        }
      }
      const clickText = label => evaluate('Array.from(document.querySelectorAll("button")).find(b => b.textContent === ' + JSON.stringify(label) + ').click()')
      const clickLabel = label => evaluate('document.querySelector(' + JSON.stringify('button[aria-label="' + label + '"]') + ').click()')
      const video = 'document.querySelector("video")'
      await until('document.querySelector(".dmy") && document.body.innerText.includes("扫码登录")')
      await clickText('扫码登录')
      await until('document.querySelector(".dmy-auth-qr")?.naturalWidth > 0')
      await evaluate('moyuFixture.login(); moyuFixture.missFeed()')
      await until('document.querySelector(".dmy-diagnostics summary")?.textContent === "读取诊断"')
      assert.equal(await evaluate('moyuFixture.trace.filter(r => r[1] === "douyin-moyu/auth/complete").length'), 1)
      assert.equal(await evaluate('!!document.querySelector(".dmy-auth-qr")'), false)
      await evaluate('document.querySelector(".dmy-diagnostics summary").click()')
      await until('document.querySelector(".dmy-diagnostics").innerText.includes("/aweme/v1/web/fixture/")')
      await evaluate('moyuFixture.disconnectOnce()')
      await clickText('转入后台并重试推荐')
      await until(video + '?.readyState >= 2')
      assert.equal(await evaluate('moyuFixture.trace.filter(r => r[1] === "douyin-moyu/feed/connection").length'), 1)
      const dimensions = await evaluate('document.querySelector("video").getBoundingClientRect().toJSON()')
      assert.ok(dimensions.width > 100 && dimensions.height > 180)
      assert.equal(await evaluate('getComputedStyle(document.querySelector("video")).objectFit'), 'contain')
      const screen = await evaluate('document.querySelector(".dmy-screen").getBoundingClientRect().toJSON()')
      assert.ok(Math.abs(screen.width - dimensions.width) <= 1 && Math.abs(screen.height - dimensions.height) <= 1)
      const item = 'document.querySelector(".dmy-dm-item")'
      const x = () => evaluate(item + '.getBoundingClientRect().x')
      const movement = async () => {
        const start = await x()
        await until(item + '.getBoundingClientRect().x < ' + (start - 5))
      }
      await until('document.querySelectorAll(".dmy-dm-lane").length === 4')
      assert.ok(await x() >= screen.x && await x() < screen.right)
      assert.equal(await evaluate('getComputedStyle(document.querySelector(".dmy-danmaku-layer")).pointerEvents'), 'none')
      assert.ok(await evaluate('[...document.querySelectorAll(".dmy-dm-cycle")].every(g=>[...g.children].every((e,i,a)=>!i||e.getBoundingClientRect().left>a[i-1].getBoundingClientRect().right))'))
      assert.equal(await evaluate('moyuFixture.trace.filter(r => r[1] === "douyin-moyu/browser/background").length'), 1)
      assert.equal(await evaluate(video + '.paused'), true)
      await evaluate('moyuFixture.session("mine",{running:true})')
      await until(video + '.currentTime > 0 && !' + video + '.paused')
      await movement()
      await evaluate('moyuFixture.session("mine",{running:true,pendingInteraction:{kind:"approval"}})')
      await until(video + '.paused')
      await until('getComputedStyle(document.querySelector(".dmy-dm-stream")).animationPlayState === "paused"')
      await evaluate('Promise.all(document.querySelector(".dmy-dm-stream").getAnimations().map(a => a.ready)).then(() => true)')
      const pausedX = await x()
      await evaluate('new Promise(r=>setTimeout(r,160))')
      assert.ok(Math.abs(await x() - pausedX) < 0.2)
      await evaluate('moyuFixture.session("mine",{running:true})')
      await until('!' + video + '.paused')
      await movement()
      await evaluate('document.querySelector("button[title=关闭弹幕]").click()')
      await until('!document.querySelector(".dmy-danmaku-layer")')
      await evaluate('document.querySelector("button[title=开启弹幕]").click()')
      await until('document.querySelector(".dmy-danmaku-layer")?.dataset.source === "comments"')
      assert.equal(await evaluate('document.querySelector(".dmy-dm-item").textContent'), '这是一条热评')
      assert.equal(await evaluate('moyuFixture.trace.filter(r => r[1] === "douyin-moyu/danmaku/list").length'), 1)
      await clickLabel('暂停')
      await evaluate('moyuFixture.session("mine",{running:false})')
      await evaluate('moyuFixture.session("mine",{running:true})')
      await until(video + '.paused')
      await clickLabel('播放')
      await until('!' + video + '.paused')
      const key = await evaluate('document.querySelector("button[aria-keyshortcuts]")?.getAttribute("aria-keyshortcuts")')
      if (await evaluate('navigator.platform.toLowerCase().includes("linux")') && !key) await clickLabel('隐藏画面并静音')
      else {
        assert.ok(key, 'DSH must expose the effective shortcut')
        const modifiers = (key.includes('Meta') ? 4 : 2) | 8
        const keypress = { modifiers, key: 'M', code: 'KeyM', windowsVirtualKeyCode: 77 }
        await page.send('Input.dispatchKeyEvent', { ...keypress, type: 'keyDown' }, signal)
        await page.send('Input.dispatchKeyEvent', { ...keypress, type: 'keyUp' }, signal)
      }
      await until(video + '.muted && ' + video + '.paused && !' + video + '.getClientRects().length')
      assert.equal(await evaluate('document.querySelector("#chip").innerText'), '已暂停')
      await clickText('恢复画面')
      await until('!' + video + '.paused')
      await evaluate('moyuFixture.visible(false)')
      await until(video + '.paused')
      await evaluate('moyuFixture.visible(true)')
      await until('!' + video + '.paused')
      await clickText('让大肥鱼看这条')
      await until('document.body.innerText.includes("已排入当前会话")')
      const share = await evaluate('moyuFixture.prompts[0]')
      assert.equal(share.sessionId, 'mine')
      assert.equal(share.mode, 'queue')
      assert.equal(share.content[1].type, 'image')
      assert.ok(share.content[1].data.startsWith('/9j/'))
      assert.match(share.content[0].text, /这是一条热评/)
      await clickText('看这段')
      await until('moyuFixture.prompts.length === 2')
      assert.match(await evaluate('moyuFixture.prompts[1].content[0].text'), /这一段的正文/)
      assert.equal(await evaluate('new Set(moyuFixture.trace.filter(r => r[1] === "douyin-moyu/history/watch").map(r => r[2].viewId)).size'), 1)
      assert.ok(await evaluate('moyuFixture.trace.some(r => r[1] === "douyin-moyu/history/watch" && r[2].positionMs > 0)'))
      await clickText('热评')
      await until('document.querySelector("[role=dialog]")?.innerText.includes("这是一条热评")')
      assert.ok(await evaluate('Math.abs(document.querySelector(".dmy-drawer").getBoundingClientRect().height - Math.min(520,document.querySelector(".dmy-body").clientHeight*.62)) < 2'))
      await clickText('展开回复')
      await until('document.querySelector(".dmy-subcomments")?.innerText.includes("这是楼中楼")')
      await clickText('回复')
      await clickText('让大肥鱼拟回复')
      await until('document.querySelector(".dmy-editor textarea")?.value === "来自本会话的草稿"')
      await clickText('预览并核对')
      await until('document.querySelector(".dmy-confirm")?.innerText.includes("测试号")')
      assert.equal(await evaluate('moyuFixture.trace.filter(r=>r[1].endsWith("action/confirm")).length'), 0)
      await clickText('确认回复')
      await until('document.querySelector(".dmy-editor")?.innerText.includes("已提交")')
      await clickLabel('关闭热评')
      await until('document.activeElement === document.querySelector("button[title=热评]")')
      assert.equal(await evaluate('document.querySelector(".dmy").scrollWidth <= document.querySelector(".dmy").clientWidth'), true)
      await evaluate('document.querySelector(".dmy").focus()')
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown' }, signal)
      await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown' }, signal)
      await until('document.querySelector(".dmy-link")?.href === "https://www.douyin.com/video/22"')
      assert.equal(await evaluate('!!document.querySelector(".dmy-dm-item")'), false)
      assert.equal(await evaluate('document.querySelector(".dmy-link").target'), '_blank')
      await evaluate('moyuFixture.recommend("11")')
      await until('document.body.innerText.includes("大肥鱼推荐")')
      assert.equal(await evaluate('document.querySelector(".dmy-link").href'), 'https://www.douyin.com/video/22')
      await clickText('观看')
      await until(video + '?.readyState >= 2 && !' + video + '.paused')
      await evaluate('moyuFixture.challenge()')
      await clickLabel('上一条')
      await until('document.body.innerText.includes("抖音需要安全验证") && !document.querySelector("video")')
      assert.ok(await evaluate('document.querySelector(".dmy-content").innerText.includes("可见验证控件 · #captcha_container")'))
      await clickText('打开浏览器窗口验证')
      await until('document.body.innerText.includes("已完成，继续读取")')
      await evaluate('moyuFixture.finishChallenge()')
      await until('document.querySelector(".dmy-link")?.href === "https://www.douyin.com/video/22"')
      await evaluate('moyuFixture.challenge()')
      await clickLabel('下一条')
      await until('document.body.innerText.includes("抖音需要安全验证")')
      await clickText('打开浏览器窗口验证')
      await until('document.body.innerText.includes("已完成，继续读取")')
      await evaluate('moyuFixture.settings()')
      await until('document.querySelector(".dmy-settings")?.innerText.includes("/fixture/private/chrome-profile")')
      await until('document.querySelector(".dmy-settings").innerText.includes("已完成，继续读取")')
      await evaluate('Array.from(document.querySelectorAll(".dmy-settings button")).find(b => b.textContent === "已完成，继续读取").click()')
      await until(video + '?.readyState >= 2 && !document.querySelector(".dmy-content").innerText.includes("抖音需要安全验证")')
      assert.equal(await evaluate('document.querySelector("[name=allowInteractions]").checked'), false)
      assert.equal(await evaluate('document.querySelector("[name=directDouyin]").checked'), false)
      await evaluate('document.querySelector("[name=directDouyin]").click()')
      await evaluate('document.querySelector("[name=companionDefault]").click()')
      await clickText('保存设置')
      await until('document.querySelector(".dmy-settings").innerText.includes("设置已保存")')
      assert.deepEqual(await evaluate('moyuFixture.saves[0]'), { ops: [{ op: 'set', path: ['directDouyin'], value: true },
        { op: 'set', path: ['companionDefault'], value: false }], revision: 1 })
      await evaluate('moyuFixture.conflict(); document.querySelector("[name=allowInteractions]").click()')
      await clickText('保存设置')
      await until('document.querySelector(".dmy-settings").innerText.includes("保存未生效")')
      assert.equal(await evaluate('document.querySelector("[name=directDouyin]").checked'), true)
      assert.equal(await evaluate('document.querySelector("[name=allowInteractions]").checked'), false)
      await clickText('导出偏好')
      await until('document.querySelector(".dmy-settings").innerText.includes("已处理的偏好项 · 2")')
      await clickText('恢复偏好')
      await until('document.querySelector(".dmy-settings").innerText.includes("已处理的偏好项 · 1")')
      await clickText('检查登录状态')
      await until('document.querySelector(".dmy-settings").innerText.includes("已登录")')
      await evaluate('moyuFixture.closeSettings()')
      await clickLabel('视频库')
      await until('document.querySelector(".dmy-library-content")?.innerText.includes("小鱼在游泳")')
      await until(video + '.paused')
      await evaluate('document.querySelector(".dmy-video-row button").click()')
      await until('!document.querySelector(".dmy-library") && moyuFixture.trace.some(t=>t[1].endsWith("history/resume"))')
      await clickLabel('视频库')
      await clickText('收藏')
      await until('document.querySelector(".dmy-library-content")?.innerText.includes("来自favorites")')
      await clickText('喜欢')
      await until('document.querySelector(".dmy-library-content")?.innerText.includes("来自likes")')
      await clickText('搜索')
      await until('!!document.querySelector(".dmy-search input")')
      await evaluate('document.querySelector(".dmy-search input").focus()')
      await page.send('Input.insertText', { text: '海浪' }, signal)
      await evaluate('document.querySelector(".dmy-search select").value="2";document.querySelector(".dmy-search select").dispatchEvent(new Event("change",{bubbles:true}))')
      await evaluate('document.querySelector(".dmy-search button").click()')
      await until('document.querySelector(".dmy-library-content")?.innerText.includes("来自search")')
      assert.ok(await evaluate('moyuFixture.trace.some(r=>r[1].endsWith("catalog/list")&&r[2].keyword==="海浪"&&r[2].sort===2)'))
      await clickText('投稿')
      await until('!!document.querySelector(".dmy-editor textarea")')
      await evaluate(`(() => {
        const upload = document.querySelector(".dmy-editor input[type=file]")
        const items = new DataTransfer()
        items.items.add(new File([new Uint8Array(405000)],"fixture.mp4",{type:"video/mp4"}))
        upload.files=items.files
        upload.dispatchEvent(new Event("change",{bubbles:true}))
        document.querySelector(".dmy-editor textarea").focus()
      })()`)
      await page.send('Input.insertText', { text: '视频文案' }, signal)
      await clickText('预览并核对')
      await until('document.querySelector(".dmy-confirm")?.innerText.includes("视频文案")')
      assert.equal(await evaluate('moyuFixture.trace.filter(r=>r[1].endsWith("publish/chunk")).length'), 0)
      await clickText('确认上传素材')
      await until('document.querySelector(".dmy-confirm")?.innerText.includes("确认投稿")')
      assert.equal(await evaluate('moyuFixture.trace.filter(r=>r[1].endsWith("publish/chunk")).length'), 2)
      assert.equal(await evaluate('moyuFixture.trace.filter(r=>r[2].step==="publish").length'), 0)
      await clickText('确认投稿')
      await until('document.querySelector(".dmy-editor")?.innerText.includes("已提交")')
      assert.equal(await evaluate('document.querySelector(".dmy-library-content").scrollWidth <= document.querySelector(".dmy-library-content").clientWidth'), true)
      await clickLabel('关闭视频库')
      await until('!document.querySelector(".dmy-library")')
      assert.ok(await evaluate('moyuFixture.trace.every(row => row[0] === "/api" && row[1].startsWith("douyin-moyu/"))'))
    }, signal))
  } finally {
    await browser.dispose()
    const closed = new Promise(resolve => server.close(resolve))
    server.closeAllConnections()
    await closed
    await rm(dir, { recursive: true, force: true })
  }
})
