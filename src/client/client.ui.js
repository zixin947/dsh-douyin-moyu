window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.ui.js',
  factory(require) {
    const { createElement: h } = require('react')
    const zh = {
      readDiagnostics: '读取诊断', pageAddress: '当前页面', requestedAddress: '请求页面', apiPaths: '最近的接口路径',
      noApiPaths: '未观察到相关接口', backgroundRetry: '转入后台并重试推荐',
      verifyTitle: '抖音需要安全验证', verifyLogin: '抖音需要验证登录身份',
      verifyHint: '请在官网完成验证，保留窗口，回到这里点击「已完成，继续读取」。', verifyOpen: '打开浏览器窗口验证',
      verifyClosed: '验证窗口已关闭，请重新打开并保留它，再回这里继续。', verifyLeftSite: '请重新打开官网页面后继续。', reasonPage: '官网页面要求验证',
      verifyReturn: '返回验证窗口', verifyFinish: '已完成，继续读取', reasonElement: '可见验证控件', reasonUrl: '验证页面路径',
      reasonTitle: '验证页面标题', reasonResponse: '官网接口要求验证', verifiedWindowHidden: '请恢复原验证窗口，再重试读取推荐。',
      title: '抖音', guide: '打开竖屏推荐和热评', follow: '伴随', followHint: '跟随当前会话自动播放或暂停',
      hide: '隐藏画面并静音', restore: '恢复画面', quiet: '已暂停', togglePrivacy: '隐藏或恢复视频画面',
      checking: '正在检查登录…', loginTitle: '登录抖音', unknown: '暂时无法确认登录状态',
      loginHint: '在抖音官网扫码后，回来检查登录状态。', opened: '已打开抖音登录窗口',
      login: '扫码登录', check: '检查登录状态', background: '转入后台', retry: '重试',
      loadingFeed: '正在读取推荐…', empty: '这次没有推荐视频', noMore: '这次没有新视频',
      feedError: '推荐暂时不可用', mediaLoading: '正在准备视频…', mediaError: '这条视频暂时无法播放',
      upstreamMediaError: '抖音媒体服务器返回 HTTP {status}。可在官网观看。', relayMediaError: '本地播放服务返回 HTTP {status}。可在官网观看。',
      mediaDecodeError: '桌面播放器无法播放此媒体源，可在官网观看。',
      original: '在抖音打开', systemBrowser: '在默认浏览器打开', gesture: '点击播放以继续', prev: '上一条', next: '下一条',
      play: '播放', pause: '暂停', mute: '静音', unmute: '开启声音', likes: '点赞',
      comments: '热评', close: '关闭热评', commentOrder: '本页按点赞数排序', loadingComments: '正在读取热评…',
      noComments: '暂无热评', commentsError: '热评暂时不可用', author: '作者', anonymous: '未知作者',
      running: '工作中', waiting: '等待确认', idle: '会话空闲', unknownActivity: '会话状态待确认',
      manual: '手动播放', manualPause: '已手动暂停', player: '抖音竖屏播放器', duration: '时长',
      share: '让大飞鱼看这条', preparing: '正在取画面和热评…', sending: '正在发送…', sent: '已排入当前会话',
      textOnly: '已排入当前会话，仅附文字', shareError: '无法确认点评请求，请查看当前会话。',
      suggested: '大飞鱼推荐', watch: '观看', dismiss: '忽略', historyError: '观看记录暂未保存',
      modelText: '当前模型仅接收文字',
    }
    const en = {
      readDiagnostics: 'Read diagnostics', pageAddress: 'Current page', requestedAddress: 'Requested page', apiPaths: 'Recent API paths',
      noApiPaths: 'No related requests observed', backgroundRetry: 'Run in background and retry',
      verifyTitle: 'Douyin requires verification', verifyLogin: 'Douyin requires sign-in verification',
      verifyHint: 'Complete verification on Douyin. Leave the window open, return here and choose Done to continue.', verifyOpen: 'Open verification window',
      verifyClosed: 'The verification window has closed. Reopen it and leave it open to continue.', verifyLeftSite: 'Reopen the Douyin page to continue.', reasonPage: 'Douyin page requires verification',
      verifyReturn: 'Return to verification window', verifyFinish: 'Done, continue reading', reasonElement: 'Visible verification control',
      reasonUrl: 'Verification page path', reasonTitle: 'Verification page title', reasonResponse: 'Douyin requested verification', verifiedWindowHidden: 'Restore the verification window and retry.',
      title: 'Douyin', guide: 'Open the video feed and comments', follow: 'Follow agent', followHint: 'Follow playback of the current session',
      hide: 'Hide and mute video', restore: 'Restore video', quiet: 'Paused', togglePrivacy: 'Hide or restore video',
      checking: 'Checking sign-in…', loginTitle: 'Sign in to Douyin', unknown: 'Sign-in status is unknown',
      loginHint: 'Scan the code on Douyin, then return here to check your sign-in.', opened: 'Douyin sign-in window is open',
      login: 'Scan to sign in', check: 'Check sign-in', background: 'Run in background', retry: 'Retry',
      loadingFeed: 'Loading videos…', empty: 'No videos in this batch', noMore: 'No new videos in this batch',
      feedError: 'Feed unavailable', mediaLoading: 'Preparing video…', mediaError: 'This video could not be played',
      upstreamMediaError: 'Douyin returned HTTP {status}. You can watch on its website.', relayMediaError: 'The local player service returned HTTP {status}. You can watch on Douyin.',
      mediaDecodeError: 'The desktop player could not play this source. You can watch on Douyin.',
      original: 'Open on Douyin', systemBrowser: 'Open in default browser', gesture: 'Press play to continue', prev: 'Previous video', next: 'Next video',
      play: 'Play', pause: 'Pause', mute: 'Mute', unmute: 'Unmute', likes: 'Likes',
      comments: 'Top comments', close: 'Close comments', commentOrder: 'This page, sorted by likes', loadingComments: 'Loading comments…',
      noComments: 'No comments yet', commentsError: 'Comments unavailable', author: 'Creator', anonymous: 'Unknown creator',
      running: 'Working', waiting: 'Waiting for input', idle: 'Session idle', unknownActivity: 'Session status unknown',
      manual: 'Manual playback', manualPause: 'Manually paused', player: 'Douyin video player', duration: 'Duration',
      share: 'Ask the agent to watch', preparing: 'Gathering frames and comments…', sending: 'Sending…', sent: 'Queued in this session',
      textOnly: 'Queued in this session with text only', shareError: 'Could not confirm the request. Check this session.',
      suggested: 'Agent recommendation', watch: 'Watch', dismiss: 'Dismiss', historyError: 'Watch history could not be saved',
      modelText: 'The current model accepts text only',
    }

    const paths = {
      film: ['M5 3.5h14v17H5z', 'm10 9 5 3-5 3z', 'M5 7h3m-3 10h3m8-10h3m-3 10h3'],
      play: ['m8 5 11 7-11 7z'], pause: ['M8 5v14M16 5v14'],
      prev: ['m6 14 6-6 6 6'], next: ['m6 10 6 6 6-6'],
      volume: ['M4 10h4l5-4v12l-5-4H4z', 'M16 9a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12'],
      mute: ['M3 10h4l5-4v12l-5-4H3z', 'm16 10 4 4m0-4-4 4'],
      comments: ['M4 5h16v12H9l-5 4z', 'M8 9h8m-8 4h5'],
      heart: ['M12 20 4.8 13C-1 6.6 7 1.5 12 7c5-5.5 13-.4 7.2 6z'],
      eye: ['M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z', 'm3 3 18 18'],
      follow: ['M3 12h4l3-7 4 14 3-7h4'], close: ['m6 6 12 12M18 6 6 18'],
      external: ['M13 4h7v7m0-7-9 9M10 6H5v13h13v-5'],
    }
    function Icon({ name = 'film', size = 18, className }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className },
      ...paths[name].map((d, key) => h('path', { d, key })))
    }

    const css = `
.dmy{box-sizing:border-box;isolation:isolate;position:relative;display:flex;flex-direction:column;height:100%;width:100%;min-height:0;min-width:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.4}
.dmy *, .dmy *::before,.dmy *::after{box-sizing:border-box}
.dmy [hidden]{display:none!important}
.dmy :where(button,a):focus-visible,.dmy:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dmy button,.dmy a.dmy-link{font:inherit;color:inherit;cursor:pointer}
.dmy button{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:32px;min-height:32px;padding:4px 7px;border:0;border-radius:7px;background:transparent}
@media(hover:hover){.dmy button:hover{background:var(--dsw-alias-interactive-bg-hover)}}
.dmy button:disabled{opacity:.42;cursor:default}.dmy button:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active)}
.dmy button.dmy-primary{padding:7px 14px;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-inverted);font-weight:600}
.dmy .dmy-top,.dmy .dmy-controls,.dmy .dmy-meta,.dmy .dmy-drawerbar{display:flex;align-items:center;gap:4px;min-width:0;flex-wrap:wrap}
.dmy .dmy-top{padding:4px 8px;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dmy .dmy-top [role=switch][aria-checked=true]{color:var(--dsw-alias-brand-text);background:var(--dsw-alias-interactive-bg-hover-accent)}
.dmy .dmy-push{margin-inline-start:auto}
.dmy .dmy-content{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column}
.dmy .dmy-status{color:var(--dsw-alias-label-secondary);font-size:11px;overflow-wrap:anywhere}
.dmy .dmy-center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:9px;padding:18px;text-align:center;min-width:0;min-height:0;overflow:auto}
.dmy .dmy-center h3,.dmy .dmy-drawer h3{font-family:inherit;font-size:15px;line-height:1.35;font-weight:600;margin:0}
.dmy p{margin:0;overflow-wrap:anywhere}.dmy .dmy-note{color:var(--dsw-alias-label-secondary);font-size:12px}
.dmy .dmy-banner{padding:5px 9px;display:flex;align-items:center;gap:7px;flex-wrap:wrap;border-bottom:1px solid var(--dsw-alias-border-l1)}
.dmy .dmy-screen{flex:1;min-height:0;min-width:0;container-type:size;display:grid;place-items:center;background:var(--dsw-alias-bg-layer-1);overflow:hidden}
.dmy .dmy-frame{position:relative;inline-size:min(100cqw,56.25cqh);aspect-ratio:9/16;max-height:100%;background:var(--dsw-alias-bg-mask-photo);overflow:hidden}
.dmy video{display:block;width:100%;height:100%;object-fit:contain}
.dmy .dmy-transport{flex:none;padding:8px 10px 6px;display:grid;gap:5px;min-width:0}
.dmy .dmy-meta{gap:7px}.dmy .dmy-meta strong{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1}
.dmy .dmy-stat{color:var(--dsw-alias-label-secondary);font-size:12px;display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums}
.dmy .dmy-caption{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dmy .dmy-push-note{flex-basis:100%;min-width:0}
.dmy .dmy-controls{border-top:1px solid var(--dsw-alias-border-l1);padding-top:3px}
.dmy .dmy-link{color:var(--dsw-alias-link);display:inline-flex;align-items:center;gap:4px}
.dmy .dmy-diagnostics{min-width:0;max-width:100%;text-align:start;font-size:12px;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}
.dmy .dmy-diagnostics summary{cursor:pointer}.dmy .dmy-diagnostics ul{margin:2px 0;padding-inline-start:18px}
.dmy .dmy-issue{color:var(--dsw-alias-state-error-primary);font-size:12px;overflow-wrap:anywhere}
.dmy .dmy-drawer{flex:0 1 auto;min-height:0;max-height:55%;display:flex;flex-direction:column;padding:10px 12px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:11px 11px 0 0;overflow:hidden}
.dmy .dmy-comments{overflow:auto;overscroll-behavior:contain;min-height:0;list-style:none;margin:6px 0 0;padding:0}
.dmy .dmy-comments li{padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1);display:grid;gap:3px}
.dmy svg{flex:none}.dmy .dmy-actions{display:flex;gap:4px;justify-content:center;align-items:center;flex-wrap:wrap}
@media(prefers-reduced-motion:reduce){.dmy *{scroll-behavior:auto}}
`
    function verificationReason(t, reason) {
      if (!reason) return ''
      const key = { element: 'reasonElement', url: 'reasonUrl', title: 'reasonTitle', response: 'reasonResponse', page: 'reasonPage' }[reason.source]
      return key ? [t(key), reason.match].filter(Boolean).join(' · ') : ''
    }
    return { dictionaries: { zh, en }, css, Icon, verificationReason }
  },
})
