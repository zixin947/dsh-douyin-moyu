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

    function makeBody({ model, ui, call, privacy, shortcuts, binding }) {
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
      function notice(title, detail, actions, error = false, extra) {
        return h('div', { className: 'dmy-center' }, h('h3', { role: 'status' }, title),
          detail && h('p', { className: error ? 'dmy-issue' : 'dmy-note' }, detail),
          actions && h('div', { className: 'dmy-actions' }, ...actions), extra)
      }
      function pauseQuietly(el) {
        if (el) { el.muted = true; el.pause() }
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
        const decision = model.playback(policy, activity, visible, hidden || !!state.verification)
        const [attempt, retryPlay] = useReducer(n => n + 1, 0)
        const [blockedUrl, setBlockedUrl] = useState(null)
        const root = useRef(null)
        const screen = useRef(null)
        const video = useRef(null)
        const restore = useRef(null)
        const hide = useRef(null)
        const openDrawer = useRef(null)
        const closeDrawer = useRef(null)
        const wasFocused = useRef(false)
        const clip = state.items[state.index]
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

        useLayoutEffect(() => {
          const el = video.current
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
        }, [comments.open, hidden])
        const dismiss = () => { player.closeComments(); requestAnimationFrame(() => openDrawer.current?.focus()) }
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
          if (state.auth === 'checking') return notice(t('checking'))
          const title = state.loginOpen ? 'opened' : state.auth === 'unknown' ? 'unknown' : 'loginTitle'
          return notice(t(title), state.authError || t('loginHint'), [
            button(t(state.loginOpen ? 'check' : 'login'), () => state.loginOpen ? player.checkAuth() : player.openLogin(),
              { className: 'dmy-primary', disabled: state.authBusy }),
            button(t(state.loginOpen ? 'login' : 'check'), () => state.loginOpen ? player.openLogin() : player.checkAuth(), { disabled: state.authBusy }),
          ], !!state.authError)
        }
        function feedDiagnostics() {
          const d = state.feedDiagnostics
          if (!d) return null
          return h('details', { className: 'dmy-diagnostics' }, h('summary', null, t('readDiagnostics')),
            d.inVerificationWindow && d.visibility === 'hidden' && h('p', null, t('verifiedWindowHidden')),
            d.pageTitle && h('p', null, d.pageTitle),
            h('p', null, t(d.pageUrl ? 'pageAddress' : 'requestedAddress') + ' · ' + (d.pageUrl || d.requestedUrl)),
            h('p', null, t('apiPaths')), d.apiPaths?.length
              ? h('ul', null, ...d.apiPaths.map(path => h('li', { key: path }, path)))
              : h('p', null, t('noApiPaths')))
        }
        function feedRetry(primary) {
          const hiddenWindow = state.feedDiagnostics?.browserMode === 'headed' && state.feedDiagnostics.visibility === 'hidden' && !state.feedDiagnostics.inVerificationWindow
          return button(t(hiddenWindow ? 'backgroundRetry' : 'retry'), () => hiddenWindow ? player.background(true) : player.fetchFeed(),
            { disabled: state.authBusy, className: primary ? 'dmy-primary' : undefined })
        }
        function feedView() {
          if (state.feed === 'error' || state.feed === 'empty') {
            return notice(t(state.feed === 'empty' ? 'empty' : 'feedError'), state.feedError,
              [feedRetry(true)], true, feedDiagnostics())
          }
          return notice(t('loadingFeed'))
        }
        function mediaView() {
          if (media.status === 'error') {
            let reason = media.message
            if (media.httpStatus >= 400) reason = t('upstreamMediaError').replace('{status}', String(media.httpStatus))
            else if (media.relayStatus >= 400) reason = t('relayMediaError').replace('{status}', String(media.relayStatus))
            else if ([3, 4].includes(media.browserCode)) reason = t('mediaDecodeError')
            return notice(t('mediaError'), typeof media.openError === 'string' ? media.openError : reason, [
              button(t('retry'), () => player.loadMedia()),
              h('a', { className: 'dmy-link', href: model.watchUrl(clip), target: '_blank', rel: 'noopener noreferrer',
                onClick: event => {
                  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || media.openError) return
                  event.preventDefault()
                  void player.openOfficial()
                } }, t(media.openError ? 'systemBrowser' : 'original'), h(Icon, { name: 'external', size: 14 })),
            ], true)
          }
          if (media.status !== 'ready') return notice(t('mediaLoading'))
          return h('div', { className: 'dmy-frame' },
            h('video', { key: clip.awemeId + media.url, ref: video, src: media.url, poster: clip.coverUrl || undefined,
              playsInline: true, muted: decision.muted, loop: true, preload: 'metadata', disablePictureInPicture: true,
              'aria-label': clip.desc || t('player'), onPlaying: () => {
                setBlockedUrl(null)
                if (visible && !privacy.snapshot() && !document.hidden && !tab.signal.aborted) void player.markWatched(sessionId)
              }, onError: event => player.mediaError(media.url, event.currentTarget.error?.code) }))
        }
        function drawer() {
          return h('section', { className: 'dmy-drawer', role: 'dialog', 'aria-label': t('comments') },
            h('div', { className: 'dmy-drawerbar' }, h('h3', null, t('comments')),
              h('span', { className: 'dmy-status' }, t('commentOrder')),
              iconButton(t('close'), 'close', dismiss, { ref: closeDrawer, className: 'dmy-push' })),
            comments.status === 'loading' && h('p', { role: 'status' }, t('loadingComments')),
            comments.status === 'error' && h('div', { className: 'dmy-banner' }, h('span', { role: 'status' }, comments.message || t('commentsError')),
              button(t('retry'), () => player.showComments())),
            comments.status === 'ready' && (comments.items.length ? h('ul', { className: 'dmy-comments' },
              ...comments.items.map(item => h('li', { key: item.id }, h('div', { className: 'dmy-meta' },
                h('strong', null, item.author?.nickname || t('anonymous')),
                h('span', { className: 'dmy-stat', title: t('likes') }, h(Icon, { name: 'heart', size: 13 }), count(item.digg))),
              h('p', null, item.text)))) : h('p', { role: 'status' }, t('noComments'))))
        }
        const manualPlayback = !policy.follow || (policy.manualAt === activity && activity !== 'running')
        const phaseLabel = policy.paused ? 'manualPause' : manualPlayback ? 'manual' : activity === 'unknown' ? 'unknownActivity' : activity
        const playLabel = decision.play && !blocked ? 'pause' : 'play'
        const seconds = Number.isFinite(clip?.duration) ? Math.floor(clip.duration / 1000) : null
        return h('section', { className: 'dmy', ref: root, tabIndex: 0, 'aria-label': t(hidden ? 'quiet' : 'player'), onKeyDown: keyDown },
          h('style', null, css),
          hidden && h('div', { className: 'dmy-center' }, button(t('restore'), privacy.toggle, { ref: restore })),
          h('div', { className: 'dmy-content', hidden },
            h('div', { className: 'dmy-top' },
              h('button', { type: 'button', role: 'switch', 'aria-checked': policy.follow, title: t('followHint'),
                onClick: () => dispatch({ type: 'follow' }) }, h(Icon, { name: 'follow', size: 15 }), t('follow')),
              h('span', { className: 'dmy-status' }, t(phaseLabel)),
              iconButton(t('hide'), 'eye', privacy.toggle, { ref: hide, className: 'dmy-push',
                title: [t('hide'), privacyKey].filter(Boolean).join(' · '), 'aria-keyshortcuts': privacyKey || undefined })),
            state.auth === 'authenticated' && state.loginOpen && h('div', { className: 'dmy-banner' },
              button(t('background'), () => player.background(), { disabled: state.authBusy }),
              state.authError && h('span', { role: 'status' }, state.authError)),
            state.push && h('div', { className: 'dmy-banner' }, h('p', { role: 'status', className: 'dmy-caption dmy-push-note', title: state.push.clip.title },
              t('suggested') + ' · ' + (state.push.clip.title || state.push.clip.awemeId)),
              state.push.reason && h('p', { className: 'dmy-caption dmy-note dmy-push-note', title: state.push.reason }, state.push.reason),
              button(t('watch'), () => player.acceptPush(), { disabled: state.auth !== 'authenticated' }),
              button(t('dismiss'), () => player.update({ push: null }))),
            state.verification ? notice(t(state.verification.kind === 'login-verification' ? 'verifyLogin' : 'verifyTitle'),
              state.verifyError || t(({ closed: 'verifyClosed', 'left-site': 'verifyLeftSite' })[state.verification.windowIssue] || 'verifyHint'), [
                state.verification.opened && button(t('verifyFinish'), () => player.verify(true), { disabled: state.verifyBusy, key: 'finish', className: 'dmy-primary' }),
                button(t(state.verification.opened ? 'verifyReturn' : 'verifyOpen'), () => player.verify(), {
                  disabled: state.verifyBusy, key: 'open', className: state.verification.opened ? undefined : 'dmy-primary' }),
              ], !!state.verifyError, state.verification.reason && h('small', { className: 'dmy-note' }, ui.verificationReason(t, state.verification.reason))) : state.auth !== 'authenticated' ? authView() : !clip ? feedView() : h(React.Fragment, null,
              (state.feed === 'error' || state.feed === 'no-more') && h('div', { className: 'dmy-banner', role: 'status' },
                state.feedError || t(state.feed === 'no-more' ? 'noMore' : 'feedError'), feedRetry(false), feedDiagnostics()),
              h('div', { className: 'dmy-screen', ref: screen, onPointerDown: event => {
                if (!event.target.closest('a,button')) root.current?.focus({ preventScroll: true })
              } }, mediaView()),
              h('div', { className: 'dmy-transport', hidden: comments.open },
                h('div', { className: 'dmy-meta' }, h('strong', { title: t('author') }, clip.author?.nickname || t('anonymous')),
                  h('span', { className: 'dmy-stat', 'aria-label': t('likes') + ' ' + count(clip.stats?.digg) },
                    h(Icon, { name: 'heart', size: 14 }), count(clip.stats?.digg)),
                  seconds !== null && h('span', { className: 'dmy-stat', title: t('duration') },
                    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0'))),
                clip.desc && h('p', { className: 'dmy-caption', title: clip.desc }, clip.desc),
                blocked && h('p', { role: 'status', className: 'dmy-note' }, t('gesture')),
                h('div', { className: 'dmy-controls' },
                  iconButton(t('prev'), 'prev', () => player.step(-1), { disabled: state.index === 0 }),
                  iconButton(t(playLabel), playLabel, togglePlay, { disabled: media.status !== 'ready' }),
                  iconButton(t('next'), 'next', () => player.step(1), { disabled: state.feed === 'loading' }),
                  iconButton(t(policy.muted ? 'unmute' : 'mute'), policy.muted ? 'mute' : 'volume', () => dispatch({ type: 'mute' })),
                  h('button', { type: 'button', ref: openDrawer, className: 'dmy-push', 'aria-expanded': comments.open,
                    onClick: () => comments.open ? dismiss() : player.showComments() }, h(Icon, { name: 'comments', size: 16 }), t('comments'))),
                h('div', { className: 'dmy-controls' },
                  button(t('share'), () => player.shareCurrent(sessionId, binding), {
                    disabled: !sessionId || !['idle', 'error'].includes(state.share) }),
                  state.share !== 'idle' && h('span', { className: 'dmy-status', role: 'status' },
                    state.share === 'error' ? (state.shareError || t('shareError')) :
                      [t(state.share === 'text-only' ? 'textOnly' : state.share), state.shareNote === 'model-no-image' ? t('modelText') : state.shareNote].filter(Boolean).join(' · ')),
                  state.historyError && h('span', { className: 'dmy-status' }, t('historyError'))))),
            comments.open && !state.verification && drawer()))
      }
      // A new Session owns a new queue even if React reuses the dock occurrence.
      return props => h(PlayerTab, { ...props, key: props.sessionId })
    }
    return { makeBody }
  },
})
