// A test-only DSH composition. The Web shell supplies the real Cordis, module
// loader, React and ReactDOM. Session, tab and RPC services use local fixtures.
window.__ModuleLoader__.load({
  id: 'moyu-test-services',
  factory(require) {
    const React = require('react')
    const { createRoot } = require('react-dom/client')
    return { apply(ctx) {
      const seats = new Map(), dict = new Map()
      const put = (map, key, value) => { map.set(key, value); return () => map.delete(key) }
      const changes = new EventTarget()
      const subscribe = fn => { changes.addEventListener('update', fn); return () => changes.removeEventListener('update', fn) }
      const notify = () => changes.dispatchEvent(new Event('update'))
      const lifetime = new AbortController()
      let info = { tab: { title: '抖音', visible: true, signal: lifetime.signal } }
      let statuses = new Map([['mine', { running: false }], ['elsewhere', { running: true }]])
      let loggedIn = false, feedTimeout = false, offlineOnce = false
      let recommendation = null
      const trace = [], prompts = [], saves = []
      let settingsState = { status: 'ready', writable: true, revision: 1,
        value: { executablePath: '', companionDefault: true, allowInteractions: false } }
      let conflict = false, verification = null, armChallenge = false, verificationVersion = 'idle', changesToGate = 0
      const nativeForm = { subscribe, getSnapshot: () => settingsState,
        async mutate(ops, revision) {
          saves.push({ ops, revision })
          if (conflict || revision !== settingsState.revision) {
            conflict = false
            settingsState = { ...settingsState, revision: settingsState.revision + 1 }
            notify()
            return false
          }
          const value = { ...settingsState.value }
          for (const op of ops) value[op.path[0]] = op.op === 'set' ? op.value : ''
          settingsState = { ...settingsState, revision: revision + 1, value }
          notify()
          return true
        } }
      ctx.provide('configForms', { get: () => nativeForm })
      const session = { async prompt(content, mode, _signal, requestId) {
        prompts.push({ sessionId: 'mine', content, mode, requestId })
        return { ok: true, value: { accepted: true } }
      } }
      const t = key => dict.get('douyinMoyu').zh[key]
      ctx.provide('locale', { bind: () => t, subscribe: () => () => {}, register: (ns, copy) => put(dict, ns, copy) })
      ctx.provide('sidebarRightTabs', { register: () => () => {} })
      ctx.provide('sessions', { binding: id => id === 'mine' ? { session } : undefined })
      ctx.provide('slots', { inject: (_, setup) => setup(), register: (row, component) => put(seats, row.name, component) })
      ctx.provide('connection', { rpc: { async call(channel, method, params, signal) {
        signal.throwIfAborted()
        trace.push([channel, method, params])
        const clips = ['11', '22'].map((id, i) => ({ awemeId: id, desc: '片段 ' + id,
          author: { nickname: '测试作者' }, stats: { digg: 14 + i }, duration: 1000,
          watchUrl: 'https://www.douyin.com/video/' + id }))
        const key = method.slice('douyin-moyu/'.length)
        if (key === 'feed/list' && offlineOnce && !feedTimeout) {
          offlineOnce = false
          return { ok: false, error: { code: 'moyu/navigation-failed', message: '断线',
            details: { requestedUrl: 'https://www.douyin.com/', networkCode: 'net::ERR_CONNECTION_CLOSED' } } }
        }
        if (key === 'feed/list' && feedTimeout) {
          feedTimeout = false
          return { ok: false, error: { code: 'moyu/data-unavailable', message: '抖音推荐页未返回可识别的视频。',
            details: { requestedUrl: 'https://www.douyin.com/', pageUrl: 'https://www.douyin.com/jingxuan', pageTitle: '抖音精选',
              browserMode: 'headed', visibility: 'hidden', apiPaths: ['/aweme/v1/web/fixture/'] } } }
        }
        if (armChallenge && key === 'media/url') {
          armChallenge = false
          verificationVersion = 'blocked-' + (++changesToGate)
          verification = { id: verificationVersion, kind: 'captcha', opened: false, version: verificationVersion,
            reason: { source: 'element', match: '#captcha_container' } }
        }
        if (key === 'browser/verify' && verification) {
          verificationVersion = 'opened-' + changesToGate
          verification = { ...verification, opened: true, version: verificationVersion }
        }
        if (key === 'browser/verify/finish' && verification?.opened) {
          verification = null
          verificationVersion = 'released-' + changesToGate
        }
        if (verification && key === 'media/url') {
          return { ok: false, error: { code: 'moyu/verification-required', message: '需要人工验证', details: verification } }
        }
        const auth = { status: loggedIn ? 'authenticated' : 'login_required', loggedIn, companionDefault: settingsState.value.companionDefault }
        const pending = { status: 'pending', expiresAt: 2100000000000,
          qr: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+P9ZsAAAAASUVORK5CYII=' }
        const comments = Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: i === 0 ? '这是一条热评' : '视频' + params.awemeId + '的评论' + i,
          author: { nickname: '观众' }, digg: 12 - i }))
        const values = {
          'settings/status': { directAvailable: true, executable: '/fixture/Chrome', profilePath: '/fixture/private/chrome-profile', profileExists: true,
            mode: verification?.opened ? 'headed' : 'headless', verification },
          'preferences/export': { count: 2 }, 'preferences/import': { count: 1 },
          'browser/verify': verification, 'browser/verify/finish': { mode: 'headed', verificationVersion },
          'auth/status': auth, 'auth/login': pending, 'auth/complete': loggedIn ? auth : pending,
          'browser/background': { mode: 'headless' }, 'feed/list': { items: clips }, 'feed/connection': { reachable: true },
          'comments/list': { items: params.parentId ? [{ id: '100', text: '这是楼中楼', author: { nickname: '小鱼' } }] : comments },
          'catalog/list': { items: [{ ...clips[0], title: '来自' + params.source }] },
          'account/cli': { label: '测试号' },
          'history/list': { items: [{ ...clips[0], watchedAt: Date.now(), viewId: 'first', positionMs: 500, review: '小鱼在游泳' }] },
          'history/resume': { ...clips[0], positionMs: 500 },
          'draft/begin': { id: 'only-draft' }, 'draft/status': { text: '来自本会话的草稿' },
          'reply/preview': { account: '测试号', id: 'reply', text: params.text },
          'publish/preview': { account: '测试号', id: 'publish', text: params.text },
          'publish/chunk': { offset: params.offset + (params.bytes ? atob(params.bytes).length : 0) },
          'action/confirm': { status: params.step === 'upload' ? 'uploaded' : 'submitted' },
          'danmaku/list': { source: 'comments', items: comments.map(({ id, text }) => ({ id, text })) },
          'media/url': { expiresAt: Date.now() + 60_000, url: location.origin + '/media/' + (params.awemeId || '').padStart(32, 'a') },
          'sidebar/updates': { push: params.after === recommendation?.id ? null : recommendation, verification, verificationVersion },
          'history/watch': { viewId: params.viewId },
        }
        if (method === 'douyin-moyu/watch/prepare') {
          const canvas = document.createElement('canvas')
          canvas.width = 18; canvas.height = 32
          canvas.getContext('2d').drawImage(document.querySelector('video'), 0, 0, 18, 32)
          return { ok: true, value: { video: clips.find(c => c.awemeId === params.awemeId), comments: values['comments/list'].items, issues: [],
            positionMs: params.positionMs, transcript: params.positionMs != null ? '这一段的正文' : undefined,
            frames: [{ mediaType: 'image/jpeg', timeMs: 500, data: canvas.toDataURL('image/jpeg').split(',')[1] }] } }
        }
        return { ok: true, value: values[method.slice('douyin-moyu/'.length)] }
      } } })
      const props = { sessionId: 'mine', t,
        useTabInfo: () => React.useSyncExternalStore(subscribe, () => info),
        useSessionStatus: select => React.useSyncExternalStore(subscribe, () => select(statuses)),
      }
      ctx.provide('uiRenderer', { mount(container) {
        const root = createRoot(container)
        const body = seats.get('sidebar.right.pane.tab'), title = seats.get('sidebar.right.pane.tab.title')
        root.render(React.createElement('main', { style: { width: '230px', height: '540px', display: 'flex', flexDirection: 'column' } },
          React.createElement('div', { id: 'chip' }, React.createElement(title, props)), React.createElement(body, props)))
        return () => root.unmount()
      } })
      window.moyuFixture = {
        trace, prompts, saves,
        settings() {
          const el = document.createElement('aside')
          document.body.append(el)
          const root = createRoot(el)
          root.render(React.createElement(seats.get('settings.plugins.tab'), { t }))
          this.closeSettings = () => { root.unmount(); el.remove() }
        },
        conflict() { conflict = true },
        challenge() { armChallenge = true },
        finishChallenge() {
          verification = null
          verificationVersion = 'released-' + changesToGate
        },
        login() { loggedIn = true },
        missFeed() { feedTimeout = true },
        disconnectOnce() { offlineOnce = true },
        recommend(id) { recommendation = { id: 'push-test', reason: '一起看', clip: { awemeId: id, title: '大海', author: { nickname: '作者' } } } },
        session(id, status) { statuses = new Map(statuses).set(id, status); notify() },
        visible(value) { info = { tab: { ...info.tab, visible: value } }; notify() },
      }
    } }
  },
})
