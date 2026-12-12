window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.player.js',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } = React
    const subscribeVisibility = fn => {
      document.addEventListener('visibilitychange', fn)
      return () => document.removeEventListener('visibilitychange', fn)
    }
    const isDocumentVisible = () => !document.hidden

    function makeBody({ model, ui, library, actions, call, privacy, shortcuts, binding }) {
      const { Icon, css } = ui
      const subscribeShortcut = fn => shortcuts.subscribe(fn)
      const shortcut = () => shortcuts.getSnapshot().find(row => row.id === 'douyin-moyu.privacy')?.aria || ''
      const number = new Intl.NumberFormat(document.documentElement.lang || undefined, { notation: 'compact', maximumFractionDigits: 1 })
      const count = n => Number.isFinite(n) ? number.format(n) : '—'
      function iconButton(label, glyph, onClick, props) {
        return h('button', { type: 'button', title: label, 'aria-label': label, onClick, ...props }, h(Icon, { name: glyph }))
      }
      function button(label, onClick, props) {
        return h('button', { type: 'button', onClick, ...props }, label)
      }
      function notice(title, detail, actions, error = false, extra, loading = false) {
        return h('div', { className: 'dmy-center' },
          h('div', { className: 'dmy-card' },
            loading && h('div', { className: 'dmy-spinner', 'aria-hidden': true }),
            h('h3', { role: 'status' }, title),
            detail && h('p', { className: error ? 'dmy-issue' : 'dmy-note' }, detail),
            actions && h('div', { className: 'dmy-actions' }, ...actions),
            extra))
      }
      function formatTime(sec) {
        if (!Number.isFinite(sec) || sec < 0) return '0:00'
        const s = Math.floor(sec)
        return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0')
      }
      function pauseQuietly(el) {
        if (el) { el.muted = true; el.pause() }
      }

      function DanmakuLane({ items, lane }) {
        const cycle = useRef(null)
        useLayoutEffect(() => {
          const group = cycle.current
          const size = () => {
            const width = group.getBoundingClientRect().width
            if (width) group.parentElement.style.animationDuration = width / (74 + lane * 4) + 's'
          }
          size()
          const observer = new ResizeObserver(size)
          observer.observe(group)
          return () => observer.disconnect()
        }, [items, lane])
        const spans = items.map(item => h('span', { className: 'dmy-dm-item', key: item.id }, item.text))
        return h('div', { className: 'dmy-dm-lane' }, h('div', { className: 'dmy-dm-stream' },
          h('div', { className: 'dmy-dm-cycle', ref: cycle }, spans), h('div', { className: 'dmy-dm-cycle' }, spans)))
      }

      function DanmakuLayer({ items, source, paused }) {
        const lanes = React.useMemo(() => {
          const rows = Array.from({ length: Math.min(4, items.length) }, () => [])
          items.forEach((item, i) => rows[i % rows.length].push(item))
          return rows
        }, [items])
        return h('div', { className: 'dmy-danmaku-layer' + (paused ? ' is-paused' : ''), 'data-source': source, 'aria-hidden': true },
          lanes.map((row, lane) => h(DanmakuLane, { key: lane, items: row, lane })))
      }

      function PlayerTab({ sessionId, useSessionStatus, useTabInfo, t }) {
        const { tab } = useTabInfo()
        const activity = useSessionStatus(snapshot => model.activityOf(snapshot.get(sessionId)))
        const documentVisible = useSyncExternalStore(subscribeVisibility, isDocumentVisible)
        const visible = tab.visible && documentVisible
        const hidden = useSyncExternalStore(privacy.subscribe, privacy.snapshot)
        const privacyKey = useSyncExternalStore(subscribeShortcut, shortcut)
        const [player] = useState(() => new model.Player(call))
        const state = useSyncExternalStore(player.subscribe, player.snapshot)
        const [policy, dispatch] = useReducer((p, action) => model.transition(p, action.type, action.activity), model.initialPolicy)
        const [panel, setPanel] = useState(null)
        const decision = model.playback(policy, activity, visible, hidden || !!state.verification || !!panel || !!state.cliLogin)
        const [attempt, retryPlay] = useReducer(n => n + 1, 0)
        const [blockedUrl, setBlockedUrl] = useState(null)
        const [progress, setProgress] = useState({ current: 0, total: 0 })
        const [danmakuOn, setDanmakuOn] = useState(true)
        const [playingUrl, setPlayingUrl] = useState(null)
        const root = useRef(null)
        const screen = useRef(null)
        const video = useRef(null)
        const restore = useRef(null)
        const hide = useRef(null)
        const openDrawer = useRef(null)
        const closeDrawer = useRef(null)
        const returnToComments = useRef(false)
        const wasFocused = useRef(false)
        const clip = state.items[state.index]
        const view = player.view
        const media = state.media
        const comments = state.comments
        const blocked = !!media.url && blockedUrl === media.url

        useLayoutEffect(() => { dispatch({ type: 'default', activity: state.companionDefault }) }, [state.companionDefault])
        useLayoutEffect(() => { dispatch({ type: 'activity', activity }) }, [activity])
        useLayoutEffect(() => visible ? privacy.visible(player) : undefined, [visible, player])
        useLayoutEffect(() => privacy.subscribe(() => {
          if (privacy.snapshot()) {
            wasFocused.current = root.current?.contains(document.activeElement)
            pauseQuietly(video.current)
            setPanel(null)
            if (player.snapshot().comments.open) player.closeComments()
          }
        }), [player])
        useLayoutEffect(() => {
          if (!wasFocused.current) return
          if (hidden) restore.current?.focus()
          else { hide.current?.focus(); wasFocused.current = false }
        }, [hidden])
        useEffect(() => {
          const stop = () => { pauseQuietly(video.current); player.stop() }
          tab.signal.addEventListener('abort', stop, { once: true })
          return () => { tab.signal.removeEventListener('abort', stop); stop() }
        }, [player, tab.signal])
        useEffect(() => {
          if (visible && !hidden && !tab.signal.aborted && !player.active) void player.start()
        }, [player, visible, hidden, tab.signal])
        useEffect(() => {
          if (!visible || hidden || !sessionId || tab.signal.aborted) return
          const controller = new AbortController()
          void player.listen(sessionId, AbortSignal.any([controller.signal, tab.signal]))
          return () => { controller.abort(); player.cancelShare() }
        }, [player, visible, hidden, tab.signal, sessionId])

        useEffect(() => {
          if (!visible || hidden || tab.signal.aborted || !state.cliLogin) return
          const timer = setInterval(() => {
            if (player.snapshot().cliLogin) void player.checkAuth()
          }, 3000)
          return () => clearInterval(timer)
        }, [player, visible, hidden, tab.signal, state.cliLogin?.expiresAt])

        useEffect(() => {
          if (!state.feedDiagnostics?.retryConnection || !visible || hidden || panel || state.cliLogin ||
              state.verification || tab.signal.aborted) return
          const controller = new AbortController()
          void player.recoverConnection(AbortSignal.any([controller.signal, tab.signal]))
          return () => controller.abort()
        }, [player, visible, hidden, panel, state.feedDiagnostics, !!state.verification, !!state.cliLogin, tab.signal])

        useEffect(() => {
          if (!visible || hidden || !state.loginOpen || state.verification || tab.signal.aborted) return
          const resume = () => void player.checkWebsiteLogin()
          const timer = setInterval(resume, 2000)
          window.addEventListener('focus', resume)
          return () => {
            clearInterval(timer)
            window.removeEventListener('focus', resume)
          }
        }, [player, visible, hidden, state.loginOpen, !!state.verification, tab.signal])

        useEffect(() => {
          if (!danmakuOn || !clip?.awemeId || media.status !== 'ready' || state.auth !== 'authenticated' || state.cliIssue ||
              !visible || hidden || tab.signal.aborted || state.verification) return
          void player.loadDanmaku()
          return () => player.suspendDanmaku()
        }, [player, danmakuOn, clip?.awemeId, media.status, state.auth, visible, hidden, tab.signal, !!state.verification, !!state.cliIssue])

        useLayoutEffect(() => {
          const el = video.current
          setProgress({ current: 0, total: 0 })
          return () => pauseQuietly(el)
        }, [media.url, !!state.verification])

        useLayoutEffect(() => {
          const el = video.current
          if (!el || media.status !== 'ready') return
          let current = true
          el.muted = decision.muted
          if (!decision.play || tab.signal.aborted) el.pause()
          else if (media.expiresAt <= Date.now()) void player.loadMedia()
          else if (el.paused) {
            void el.play().catch(error => {
              if (!current || error.name === 'AbortError') return
              if (error.name === 'NotAllowedError') setBlockedUrl(media.url)
              else player.mediaError(media.url, el.error?.code)
            })
          }
          return () => { current = false }
        }, [player, media, decision.play, decision.muted, attempt, tab.signal])

        useLayoutEffect(() => {
          if (comments.open && !hidden) closeDrawer.current?.focus()
          else if (returnToComments.current) {
            returnToComments.current = false
            if (!hidden) openDrawer.current?.focus()
          }
        }, [comments.open, hidden])
        const dismiss = () => { returnToComments.current = true; player.closeComments() }
        function togglePlay() {
          if (media.status !== 'ready' || hidden) return
          if (decision.play && !blocked) dispatch({ type: 'pause' })
          else {
            setBlockedUrl(null)
            dispatch({ type: 'play', activity })
            retryPlay()
          }
        }
        // Native non-passive handling belongs to the video surface only.
        // The comments list, app shell and focused text inputs keep their scrolling.
        useEffect(() => {
          const surface = screen.current
          if (!surface || hidden || !visible || !clip || comments.open) return
          const step = model.wheelStep()
          const wheel = event => {
            if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
            if (event.cancelable) event.preventDefault()
            const direction = step(event, performance.now())
            if (direction) player.step(direction)
          }
          surface.addEventListener('wheel', wheel, { passive: false })
          return () => surface.removeEventListener('wheel', wheel)
        }, [player, !!clip, hidden, visible, comments.open, !!state.verification])

        function keyDown(event) {
          if (panel) {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPanel(null) }
            return
          }
          if (hidden || state.verification || !visible || event.defaultPrevented || event.isComposing || event.nativeEvent?.isComposing ||
              event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.isContentEditable ||
              event.target.closest('input,textarea,select')) return
          if (comments.open) {
            if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss() }
            return
          }
          if (!clip) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) player.step(event.key === 'ArrowDown' ? 1 : -1)
          } else if (event.code === 'Space' && !event.target.closest('button,a')) {
            event.preventDefault()
            if (!event.repeat) togglePlay()
          }
        }

        function authView() {
          if (state.auth === 'checking') return notice(t('checking'), null, null, false, null, true)
          if (state.cliLogin) {
            return notice(t('loginTitle'), state.authError || t('loginHint'),
              [button(t('check'), () => player.checkAuth(), { disabled: state.authBusy }),
                button(t('continueWeb'), () => player.continueWatching())], !!state.authError,
              h('img', { className: 'dmy-auth-qr', src: state.cliLogin.qr, alt: t('loginQr') }))
          }
          const title = state.auth === 'unknown' ? 'unknown' : 'loginTitle'
          const checkFirst = state.auth === 'unknown'
          return notice(t(title), state.authError || (state.auth === 'unknown' ? null : t('loginHint')), [
            button(t(checkFirst ? 'check' : 'login'), () => checkFirst ? player.checkAuth() : player.openLogin(),
              { className: 'dmy-primary', disabled: state.authBusy }),
            button(t(checkFirst ? 'login' : 'check'), () => checkFirst ? player.openLogin() : player.checkAuth(),
              { className: 'dmy-ghost', disabled: state.authBusy }),
            button(t('continueWeb'), () => player.continueWatching()),
          ], !!state.authError)
        }
        function feedDiagnostics() {
          const d = state.feedDiagnostics
          if (!d) return null
          return h('details', { className: 'dmy-diagnostics' }, h('summary', null, t('readDiagnostics')),
            d.networkCode && h('p', null, d.networkCode),
            d.pageTitle && h('p', null, d.pageTitle),
            h('p', null, t(d.pageUrl ? 'pageAddress' : 'requestedAddress') + ' · ' + (d.pageUrl || d.requestedUrl)),
            h('p', null, t('apiPaths')), d.apiPaths?.length
              ? h('ul', null, ...d.apiPaths.map(path => h('li', { key: path }, path)))
              : h('p', null, t('noApiPaths')))
        }
        function feedRetry(primary) {
          const hiddenWindow = state.feedDiagnostics?.browserMode === 'headed' && state.feedDiagnostics.visibility === 'hidden'
          return button(t(hiddenWindow ? 'backgroundRetry' : 'retry'), () => hiddenWindow ? player.background(true) : player.fetchFeed(),
            { disabled: state.authBusy, className: primary ? 'dmy-primary' : undefined })
        }
        function feedView() {
          if (state.feed === 'login-required') {
            return notice(t('websiteLoginTitle'), state.authError || t(state.loginOpen ? 'websiteOpened' : 'websiteLoginHint'), [
              button(t('websiteLogin'), () => player.openWebsiteLogin(), { className: 'dmy-primary', disabled: state.authBusy }),
              feedRetry(false),
            ])
          }
          if (state.feed === 'error' || state.feed === 'empty') {
            const connection = state.feedDiagnostics?.networkCode
            const title = connection ? 'connectionLost' : state.feed === 'empty' ? 'empty' : 'feedError'
            if (connection) {
              const hint = t(state.virtualAddress ? 'virtualNetworkHint' : 'networkHint')
              return notice(t(title), hint + (state.feedDiagnostics.retryConnection ? ' ' + t('reconnecting') : ''),
                [feedRetry(true)], false, feedDiagnostics())
            }
            return notice(t(title), state.feedError,
              [feedRetry(true)], true, feedDiagnostics())
          }
          return notice(t('loadingFeed'), null, null, false, null, true)
        }
        function mediaView() {
          if (media.status === 'error') {
            let reason = media.message
            if (media.httpStatus >= 400) reason = t('upstreamMediaError').replace('{status}', String(media.httpStatus))
            else if (media.relayStatus >= 400) reason = t('relayMediaError').replace('{status}', String(media.relayStatus))
            else if ([3, 4].includes(media.browserCode)) reason = t('mediaDecodeError')
            if (media.reason) reason += ' · ' + t(media.reason)
            return notice(t('mediaError'), typeof media.openError === 'string' ? media.openError : reason, [
              button(t('retry'), () => player.loadMedia(true), { className: 'dmy-primary' }),
              h('a', { className: 'dmy-link', href: model.watchUrl(clip), target: '_blank', rel: 'noopener noreferrer',
                onClick: event => {
                  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || media.openError) return
                  event.preventDefault()
                  void player.openOfficial()
                } }, t(media.openError ? 'systemBrowser' : 'original'), h(Icon, { name: 'external', size: 14 })),
            ], true)
          }
          if (media.status !== 'ready') return notice(t('mediaLoading'), null, null, false, null, true)
          const pausedVisual = !decision.play || blocked
          return h('div', { className: 'dmy-frame', onClick: event => {
            if (!event.target.closest('button,a,input')) togglePlay()
          } },
            h('video', { key: clip.awemeId + media.url, ref: video, src: media.url, poster: clip.coverUrl || undefined,
              playsInline: true, muted: decision.muted, loop: true, preload: 'metadata', disablePictureInPicture: true,
              'aria-label': clip.desc || t('player'),
              onLoadedMetadata: event => {
                const dur = event.currentTarget.duration
                const resume = view?.positionMs / 1000
                if (view === player.view && resume > 0 && resume < dur - 0.25) event.currentTarget.currentTime = resume
                if (Number.isFinite(dur) && dur > 0) setProgress(p => ({ ...p, total: dur }))
              },
              onTimeUpdate: event => {
                const el = event.currentTarget
                if (view === player.view && el.readyState >= 1) player.progress(el.currentTime)
                if (Number.isFinite(el.currentTime)) setProgress(p => ({ current: el.currentTime, total: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : p.total }))
              },
              onPause: event => {
                if (view === player.view && event.currentTarget.readyState >= 1) player.progress(event.currentTarget.currentTime, true)
                setPlayingUrl(null)
              }, onWaiting: () => setPlayingUrl(null), onSeeking: () => setPlayingUrl(null),
              onEnded: () => setPlayingUrl(null),
              onPlaying: () => {
                setPlayingUrl(media.url)
                setBlockedUrl(null)
                if (visible && !privacy.snapshot() && !document.hidden && !tab.signal.aborted) void player.markWatched(sessionId)
              }, onError: event => player.mediaError(media.url, event.currentTarget.error?.code) }),
            pausedVisual && h('div', { className: 'dmy-play-badge', 'aria-hidden': true }, h(Icon, { name: 'play', size: 24 })))
        }
        function drawer() {
          return h(React.Fragment, null,
            h('div', { className: 'dmy-scrim', 'aria-hidden': true, onClick: dismiss }),
            h('section', { className: 'dmy-drawer', role: 'dialog', 'aria-label': t('comments') },
              h('div', { className: 'dmy-grab', 'aria-hidden': true }),
              h('div', { className: 'dmy-drawerbar' },
                h('h3', null, t('comments')),
                comments.status === 'ready' && h('span', { className: 'dmy-count-badge' }, String(comments.items.length)),
                h('span', { className: 'dmy-status' }, t(comments.source === 'website' ? 'websiteOrder' : 'commentOrder')),
                iconButton(t('close'), 'close', dismiss, { ref: closeDrawer, className: 'dmy-push' })),
              comments.status === 'loading' && h('p', { className: 'dmy-note', role: 'status', style: { padding: '14px 0' } }, t('loadingComments')),
              comments.status === 'error' && h('div', { className: 'dmy-banner' }, h('span', { role: 'status' }, comments.message || t('commentsError')),
                button(t('retry'), () => player.showComments(comments.next), { className: 'dmy-ghost' })),
              comments.items.length > 0 && h('ul', { className: 'dmy-comments' },
                ...comments.items.map(item => {
                  const name = item.author?.nickname || t('anonymous')
                  return h('li', { key: item.id },
                    h('span', { className: 'dmy-avatar', 'aria-hidden': true }, name.slice(0, 1)),
                    h('div', { className: 'dmy-comment-body' },
                      h('div', { className: 'dmy-meta' },
                        h('strong', null, name),
                        h('span', { className: 'dmy-stat dmy-push', title: t('likes') }, h(Icon, { name: 'heart', size: 13 }), count(item.digg))),
                      h('p', null, item.text),
                      comments.source !== 'website' && h(actions.Discussion, { parent: item, clip, player, sessionId, call, binding, t })))
                }),
                comments.next && comments.status === 'ready' && h('li', null,
                  button(t('more'), () => player.showComments(comments.next), { className: 'dmy-ghost' }))),
              comments.status === 'ready' && !comments.items.length && h('p', { className: 'dmy-note', role: 'status' }, t('noComments'))))
        }
        const manualPlayback = !policy.follow || (policy.manualAt === activity && activity !== 'running')
        const phaseLabel = policy.paused ? 'manualPause' : manualPlayback ? 'manual' : activity === 'unknown' ? 'unknownActivity' : activity
        const playLabel = decision.play && !blocked ? 'pause' : 'play'
        const totalSec = progress.total > 0 ? progress.total : (Number.isFinite(clip?.duration) ? clip.duration / 1000 : 0)
        const dotClass = 'dmy-dot' + (activity === 'running' ? ' is-running' : activity === 'waiting' ? ' is-waiting' : '')
        return h('section', { className: 'dmy', ref: root, tabIndex: 0, 'aria-label': t(hidden ? 'quiet' : 'player'), onKeyDown: keyDown },
          h('style', null, css),
          hidden && h('div', { className: 'dmy-center' },
            h('div', { className: 'dmy-card' },
              h(Icon, { name: 'eye', size: 22 }),
              h('h3', { role: 'status' }, t('quiet')),
              privacyKey && h('p', { className: 'dmy-note' }, privacyKey),
              button(t('restore'), privacy.toggle, { ref: restore, className: 'dmy-primary' }))),
          h('div', { className: 'dmy-content', hidden },
            h('div', { className: 'dmy-top' },
              h('button', { type: 'button', role: 'switch', 'aria-checked': policy.follow, title: t('followHint'),
                onClick: () => dispatch({ type: 'follow' }) }, h(Icon, { name: 'follow', size: 14 }), t('follow')),
              h('span', { className: 'dmy-pill' }, h('span', { className: dotClass, 'aria-hidden': true }), t(phaseLabel)),
              iconButton(t('library'), 'library', () => {
                player.closeComments()
                setPanel(panel ? null : sessionId ? 'recent' : 'search')
              }, { className: 'dmy-push', 'aria-expanded': !!panel }),
              iconButton(t('hide'), 'eye', privacy.toggle, { ref: hide,
                title: [t('hide'), privacyKey].filter(Boolean).join(' · '), 'aria-keyshortcuts': privacyKey || undefined })),
            panel && !state.verification && h(library.Library, { initial: panel, player, sessionId, binding, t, call,
              queue: state.queue, actions, formatTime, onClose: () => { setPanel(null); root.current?.focus() } }),
            state.webOnly && !state.cliLogin && h('div', { className: 'dmy-banner' },
              h('span', { role: 'status' }, state.authError || state.cliIssue?.message || t('webOnly')),
              state.cliIssue && !state.cliIssue.needsGrant
                ? button(t('retryCli'), () => player.checkAuth(), { disabled: state.authBusy })
                : button(t('login'), () => player.openLogin(), { disabled: state.authBusy })),
            state.webOnly && state.cliLogin && !state.verification && h('div', { className: 'dmy-library' }, authView()),
            state.auth === 'authenticated' && state.loginOpen && clip && h('div', { className: 'dmy-banner' },
              button(t('background'), () => player.background(), { className: 'dmy-ghost', disabled: state.authBusy }),
              state.authError && h('span', { role: 'status' }, state.authError)),
            state.push && h('div', { className: 'dmy-banner' }, h('p', { role: 'status', className: 'dmy-caption dmy-push-note', title: state.push.clip.title },
              t('suggested') + ' · ' + (state.push.clip.title || state.push.clip.awemeId)),
              state.push.reason && h('p', { className: 'dmy-caption dmy-note dmy-push-note', title: state.push.reason }, state.push.reason),
              button(t('watch'), () => player.acceptPush(sessionId), { className: 'dmy-primary' }),
              button(t('dismiss'), () => player.dismissPush(sessionId), { className: 'dmy-ghost' }),
              state.queue.length > 1 && button(t('queue') + ' · ' + state.queue.length, () => setPanel('queue'))),
            state.verification ? notice(t(state.verification.kind === 'login-verification' ? 'verifyLogin' : 'verifyTitle'),
              state.verifyError || t(({ closed: 'verifyClosed', 'left-site': 'verifyLeftSite', 'close-failed': 'closedLater' })[state.verification.windowIssue] || 'verifyHint'), [
                state.verification.opened && button(t('verifyFinish'), () => player.verify(true), { disabled: state.verifyBusy, key: 'finish', className: 'dmy-primary' }),
                button(t(state.verification.opened ? 'verifyReturn' : 'verifyOpen'), () => player.verify(), {
                  disabled: state.verifyBusy, key: 'open', className: state.verification.opened ? 'dmy-ghost' : 'dmy-primary' }),
              ], !!state.verifyError, state.verification.reason && h('small', { className: 'dmy-note' }, ui.verificationReason(t, state.verification.reason))) : state.auth !== 'authenticated' && !state.webOnly ? authView() : !clip ? feedView() : h(React.Fragment, null,
              (state.feed === 'error' || state.feed === 'no-more') && h('div', { className: 'dmy-banner', role: 'status' },
                state.feedError || t(state.feed === 'no-more' ? 'noMore' : 'feedError'), feedRetry(false), feedDiagnostics()),
              h('div', { className: 'dmy-body' },
                h('div', { className: 'dmy-stage' },
                  h('div', { className: 'dmy-screen', ref: screen, onPointerDown: event => {
                    if (!event.target.closest('a,button,input')) root.current?.focus({ preventScroll: true })
                  } }, mediaView(),
                    danmakuOn && !state.webOnly && media.status === 'ready' && (state.danmaku.items.length || comments.items.length
                      ? h(DanmakuLayer, { key: clip.awemeId, items: state.danmaku.items.length ? state.danmaku.items : comments.items,
                        source: state.danmaku.items.length ? state.danmaku.source : 'comments',
                        paused: !decision.play || blocked || playingUrl !== media.url })
                      : h('span', { className: 'dmy-dm-note', role: 'status' }, t(state.danmaku.status === 'error' ? 'danmakuError' :
                        state.danmaku.status === 'ready' ? 'noDanmaku' : 'loadingDanmaku')))),
                  h('div', { className: 'dmy-rail' },
                    h('div', { className: 'dmy-rail-item', 'aria-label': t('likes') + ' ' + count(clip.stats?.digg) },
                      h('span', { className: 'dmy-rail-btn', style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'default' }, 'aria-hidden': true },
                        h(Icon, { name: 'heart', size: 19 })),
                      h('span', { className: 'dmy-rail-label' }, count(clip.stats?.digg))),
                    h('button', { type: 'button', ref: openDrawer, className: 'dmy-rail-stack', title: t('comments'),
                      'aria-expanded': comments.open, onClick: () => comments.open ? dismiss() : player.showComments() },
                      h('span', { className: 'dmy-rail-btn' + (comments.open ? ' is-active' : ''), style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }, 'aria-hidden': true },
                        h(Icon, { name: 'comments', size: 19 })),
                      h('span', { className: 'dmy-rail-label' }, t('comments'))),
                    h('button', { type: 'button', className: 'dmy-rail-stack', title: t(danmakuOn ? 'danmakuOn' : 'danmakuOff'),
                      'aria-pressed': danmakuOn, onClick: () => setDanmakuOn(v => !v) },
                      h('span', { className: 'dmy-rail-btn' + (danmakuOn ? ' is-active' : ''), style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 700 }, 'aria-hidden': true }, '弹'),
                      h('span', { className: 'dmy-rail-label' }, t('danmaku'))),
                    h('div', { className: 'dmy-rail-item' },
                      iconButton(t(playLabel), playLabel, togglePlay, { className: 'dmy-rail-btn', disabled: media.status !== 'ready' })),
                    h('div', { className: 'dmy-rail-item' },
                      iconButton(t(policy.muted ? 'unmute' : 'mute'), policy.muted ? 'mute' : 'volume', () => dispatch({ type: 'mute' }), { className: 'dmy-rail-btn' })),
                    h('div', { className: 'dmy-rail-item' },
                      iconButton(t('prev'), 'prev', () => player.step(-1), { className: 'dmy-rail-btn', disabled: state.index === 0 })),
                    h('div', { className: 'dmy-rail-item' },
                      iconButton(t('next'), 'next', () => player.step(1), { className: 'dmy-rail-btn', disabled: state.feed === 'loading' }))),
                  h('div', { className: 'dmy-overlay-bottom' },
                    h('div', { className: 'dmy-meta' },
                      h('strong', { className: 'dmy-author', title: t('author') }, '@' + (clip.author?.nickname || t('anonymous')))),
                    clip.desc && h('p', { className: 'dmy-caption', title: clip.desc }, clip.desc),
                    blocked && h('p', { role: 'status', className: 'dmy-share-status' }, t('gesture')),
                    h('div', { className: 'dmy-share-row' },
                      h('button', { type: 'button', className: 'dmy-share-chip',
                        onClick: () => player.shareCurrent(sessionId, binding),
                        disabled: !sessionId || ['preparing', 'sending'].includes(state.share) || view?.sentPart === 'whole' },
                        h(Icon, { name: 'sparkle', size: 13 }), t('share')),
                      h('button', { type: 'button', className: 'dmy-share-chip',
                        onClick: () => player.shareCurrent(sessionId, binding, Math.round((video.current?.currentTime || 0) * 1000)),
                        disabled: !sessionId || media.status !== 'ready' || ['preparing', 'sending'].includes(state.share) ||
                          view?.sentPart === 'segment-' + Math.floor(progress.current) }, t('segment')),
                      state.share !== 'idle' && h('span', { className: 'dmy-share-status', role: 'status' },
                        state.share === 'error' ? (state.shareError || t('shareError')) :
                          [t(state.share === 'text-only' ? 'textOnly' : state.share), state.shareNote === 'model-no-image' ? t('modelText') : state.shareNote].filter(Boolean).join(' · ')),
                      state.historyError && h('span', { className: 'dmy-share-status' }, t('historyError'))),
                    totalSec > 0 && h('div', { className: 'dmy-scrub' },
                      h('input', { type: 'range', className: 'dmy-range', min: 0, max: Math.max(1, Math.floor(totalSec)),
                        value: Math.min(Math.floor(progress.current), Math.floor(totalSec)),
                        'aria-label': t('duration'),
                        onChange: event => {
                          const next = Number(event.target.value)
                          if (video.current && Number.isFinite(next)) video.current.currentTime = next
                          setProgress(p => ({ ...p, current: next }))
                        } }),
                      h('span', { className: 'dmy-time', title: t('duration') }, formatTime(progress.current) + ' / ' + formatTime(totalSec))))),
                comments.open && !state.verification && drawer()))))
      }
      // A new Session owns a new queue even if React reuses the dock occurrence.
      return props => h(PlayerTab, { ...props, key: props.sessionId })
    }
    return { makeBody }
  },
})
