window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.ui.js',
  factory(require) {
    const { createElement: h } = require('react')
    const zh = {
      readDiagnostics: '读取诊断', pageAddress: '当前页面', requestedAddress: '请求页面', apiPaths: '最近的接口路径',
      noApiPaths: '未观察到相关接口', backgroundRetry: '转入后台并重试推荐',
      verifyTitle: '抖音需要安全验证', verifyLogin: '抖音需要验证登录身份',
      verifyHint: '请在官网完成验证。窗口会自动关闭，你也可以点「已完成，继续读取」。', verifyOpen: '打开浏览器窗口验证',
      verifyClosed: '验证窗口已关闭，请重新打开并保留它，再回这里继续。', verifyLeftSite: '请重新打开官网页面后继续。', reasonPage: '官网页面要求验证',
      verifyReturn: '返回验证窗口', verifyFinish: '已完成，继续读取', reasonElement: '可见验证控件', reasonUrl: '验证页面路径',
      reasonTitle: '验证页面标题', reasonResponse: '官网接口要求验证',
      title: '抖音', guide: '打开竖屏推荐和热评', follow: '伴随', followHint: '跟随当前会话自动播放或暂停',
      hide: '隐藏画面并静音', restore: '恢复画面', quiet: '已暂停', togglePrivacy: '隐藏或恢复视频画面',
      checking: '正在检查登录…', loginTitle: '授权抖音开放 CLI', unknown: '暂时无法确认登录状态',
      loginHint: '用抖音扫一扫并确认授权，播放器会自动继续。', loginQr: '抖音开放 CLI 授权二维码',
      websiteLoginTitle: '推荐页需要网页登录', websiteLogin: '打开抖音网页登录',
      websiteLoginHint: '推荐使用抖音网页账号。完成网页登录后即可继续观看。', websiteOpened: '请在浏览器窗口完成登录。完成后窗口会自动关闭。',
      login: '扫码登录', check: '检查登录状态', background: '转入后台', retry: '重试',
      loadingFeed: '正在读取推荐…', empty: '这次没有推荐视频', noMore: '这次没有新视频',
      connectionLost: '暂时连不上抖音官网', networkHint: '请检查网络连接。', reconnecting: '网络恢复后会自动重试。',
      virtualNetworkHint: '抖音域名解析到了虚拟地址。Mac 可在抖音摸鱼设置里开启「仅本插件直连抖音」，然后重试。',
      feedError: '推荐暂时不可用', mediaLoading: '正在准备视频…', mediaError: '这条视频暂时无法播放',
      upstreamMediaError: '抖音媒体服务器返回 HTTP {status}。可在官网观看。', relayMediaError: '本地播放服务返回 HTTP {status}。可在官网观看。',
      mediaDecodeError: '桌面播放器无法播放此媒体源，可在官网观看。',
      'media-upstream': '媒体服务器暂时不可用', 'media-timeout': '连接媒体服务器超时', 'media-connect': '未能连接媒体服务器',
      'media-range': '分片范围无效', 'media-format': '响应格式不支持播放', 'media-stream': '视频传输中断', 'media-redirect': '媒体跳转无效',
      original: '在抖音打开', systemBrowser: '在默认浏览器打开', gesture: '点击播放以继续', prev: '上一条', next: '下一条',
      play: '播放', pause: '暂停', mute: '静音', unmute: '开启声音', likes: '点赞',
      comments: '热评', close: '关闭热评', commentOrder: '本页按点赞数排序', loadingComments: '正在读取热评…',
      websiteOrder: '抖音官网 · 按点赞数排序',
      danmaku: '弹幕', danmakuOn: '关闭弹幕', danmakuOff: '开启弹幕',
      loadingDanmaku: '正在读取弹幕…', noDanmaku: '此视频暂无可显示的评论', danmakuError: '弹幕暂时不可用，可重新开启重试',
      noComments: '暂无热评', commentsError: '热评暂时不可用', author: '作者', anonymous: '未知作者',
      running: '工作中', waiting: '等待确认', idle: '会话空闲', unknownActivity: '会话状态待确认',
      manual: '手动播放', manualPause: '已手动暂停', player: '抖音竖屏播放器', duration: '时长',
      share: '让大肥鱼看这条', preparing: '正在取画面和热评…', sending: '正在发送…', sent: '已排入当前会话',
      textOnly: '已排入当前会话，仅附文字', shareError: '无法确认点评请求，请查看当前会话。',
      suggested: '大肥鱼推荐', watch: '观看', dismiss: '忽略', historyError: '观看记录暂未保存',
      modelText: '当前模型仅接收文字',
    }
    const en = {
      readDiagnostics: 'Read diagnostics', pageAddress: 'Current page', requestedAddress: 'Requested page', apiPaths: 'Recent API paths',
      noApiPaths: 'No related requests observed', backgroundRetry: 'Run in background and retry',
      verifyTitle: 'Douyin requires verification', verifyLogin: 'Douyin requires sign-in verification',
      verifyHint: 'Complete verification on Douyin. The window closes automatically, or you can confirm here with Done.', verifyOpen: 'Open verification window',
      verifyClosed: 'The verification window has closed. Reopen it and leave it open to continue.', verifyLeftSite: 'Reopen the Douyin page to continue.', reasonPage: 'Douyin page requires verification',
      verifyReturn: 'Return to verification window', verifyFinish: 'Done, continue reading', reasonElement: 'Visible verification control',
      reasonUrl: 'Verification page path', reasonTitle: 'Verification page title', reasonResponse: 'Douyin requested verification',
      title: 'Douyin', guide: 'Open the video feed and comments', follow: 'Follow agent', followHint: 'Follow playback of the current session',
      hide: 'Hide and mute video', restore: 'Restore video', quiet: 'Paused', togglePrivacy: 'Hide or restore video',
      checking: 'Checking sign-in…', loginTitle: 'Authorize Douyin Open CLI', unknown: 'Sign-in status is unknown',
      loginHint: 'Scan with Douyin and approve access. The player will continue automatically.', loginQr: 'Douyin Open CLI authorization QR code',
      websiteLoginTitle: 'The feed requires web sign-in', websiteLogin: 'Open Douyin sign-in',
      websiteLoginHint: 'Sign in on the Douyin website to continue using recommendations.', websiteOpened: 'The browser window will close after you sign in.',
      login: 'Scan to sign in', check: 'Check sign-in', background: 'Run in background', retry: 'Retry',
      loadingFeed: 'Loading videos…', empty: 'No videos in this batch', noMore: 'No new videos in this batch',
      connectionLost: 'Cannot reach Douyin', networkHint: 'Check your network connection.', reconnecting: 'The feed will retry when connectivity returns.',
      virtualNetworkHint: 'Douyin resolved to a virtual address. On Mac, enable direct access in the Douyin plugin settings and retry.',
      feedError: 'Feed unavailable', mediaLoading: 'Preparing video…', mediaError: 'This video could not be played',
      upstreamMediaError: 'Douyin returned HTTP {status}. You can watch on its website.', relayMediaError: 'The local player service returned HTTP {status}. You can watch on Douyin.',
      mediaDecodeError: 'The desktop player could not play this source. You can watch on Douyin.',
      'media-upstream': 'Media server unavailable', 'media-timeout': 'Media request timed out', 'media-connect': 'Media connection failed',
      'media-range': 'Invalid range', 'media-format': 'Unsupported response type', 'media-stream': 'Transfer interrupted', 'media-redirect': 'Invalid redirect',
      original: 'Open on Douyin', systemBrowser: 'Open in default browser', gesture: 'Press play to continue', prev: 'Previous video', next: 'Next video',
      play: 'Play', pause: 'Pause', mute: 'Mute', unmute: 'Unmute', likes: 'Likes',
      comments: 'Top comments', close: 'Close comments', commentOrder: 'This page, sorted by likes', loadingComments: 'Loading comments…',
      websiteOrder: 'Douyin web · Sorted by likes',
      danmaku: 'Danmaku', danmakuOn: 'Hide danmaku', danmakuOff: 'Show danmaku',
      loadingDanmaku: 'Loading danmaku…', noDanmaku: 'No comments to display on this video', danmakuError: 'Danmaku unavailable. Toggle it to retry.',
      noComments: 'No comments yet', commentsError: 'Comments unavailable', author: 'Creator', anonymous: 'Unknown creator',
      running: 'Working', waiting: 'Waiting for input', idle: 'Session idle', unknownActivity: 'Session status unknown',
      manual: 'Manual playback', manualPause: 'Manually paused', player: 'Douyin video player', duration: 'Duration',
      share: 'Ask the agent to watch', preparing: 'Gathering frames and comments…', sending: 'Sending…', sent: 'Queued in this session',
      textOnly: 'Queued in this session with text only', shareError: 'Could not confirm the request. Check this session.',
      suggested: 'Agent recommendation', watch: 'Watch', dismiss: 'Dismiss', historyError: 'Watch history could not be saved',
      modelText: 'The current model accepts text only',
    }

    const paths = {
      library: ['M4 4v16M9 4v16M14 5l4-1 3 15-4 1z'],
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
      sparkle: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z', 'M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z'],
    }
    function Icon({ name = 'film', size = 18, className }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className },
      ...paths[name].map((d, key) => h('path', { d, key })))
    }

    const css = `
.dmy{box-sizing:border-box;color-scheme:light dark;isolation:isolate;position:relative;display:flex;flex-direction:column;height:100%;width:100%;min-height:0;min-width:0;overflow:hidden;background:var(--dsw-alias-bg-base,Canvas);color:var(--dsw-alias-label-primary,CanvasText);font:inherit;font-size:13px;line-height:1.45;user-select:none}
.dmy *,.dmy *::before,.dmy *::after{box-sizing:border-box}
.dmy [hidden]{display:none!important}
.dmy :where(button,a,input):focus-visible,.dmy:focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3578ed);outline-offset:-2px}
.dmy button,.dmy a.dmy-link{font:inherit;color:inherit;cursor:pointer;transition:background .15s ease,transform .12s ease,opacity .15s ease,border-color .15s ease}
.dmy button{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-width:30px;min-height:30px;padding:4px 8px;border:0;border-radius:8px;background:transparent}
@media(hover:hover){.dmy button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,light-dark(#eef1f5,#2e3440))}}
.dmy button:disabled{opacity:.4;cursor:default}
.dmy button:active:not(:disabled){transform:scale(.96);background:var(--dsw-alias-interactive-bg-active,light-dark(#dfe7f5,#363f4c))}
.dmy button.dmy-primary{padding:8px 16px;border-radius:999px;background:var(--dsw-alias-button-primary-fill,#275fca);color:var(--dsw-alias-label-primary-inverted,white);font-weight:600;box-shadow:0 4px 14px rgba(0,0,0,.18)}
.dmy button.dmy-ghost{padding:7px 14px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30))}
.dmy .dmy-top,.dmy .dmy-meta,.dmy .dmy-drawerbar{display:flex;align-items:center;gap:6px;min-width:0}
.dmy .dmy-top{flex:none;padding:6px 8px;gap:4px;border-bottom:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842));background:color-mix(in srgb,var(--dsw-alias-bg-base,Canvas) 82%,transparent);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);z-index:4}
.dmy .dmy-top button{flex:none;white-space:nowrap}
.dmy .dmy-top [role=switch]{height:26px;min-height:26px;padding:0 10px;border-radius:999px;font-size:12px;font-weight:500;border:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842));background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30))}
.dmy .dmy-top [role=switch][aria-checked=true]{color:var(--dsw-alias-brand-text,light-dark(#225db6,#a7c9ff));border-color:color-mix(in srgb,var(--dsw-alias-brand-primary,#3578ed) 40%,transparent);background:var(--dsw-alias-interactive-bg-hover-accent,light-dark(#e7efff,#273b5a))}
.dmy .dmy-pill{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30));color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:140px}
.dmy .dmy-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--dsw-alias-label-tertiary,rgba(150,150,160,.7))}
.dmy .dmy-dot.is-running{background:#22c55e;box-shadow:0 0 0 3px rgba(34,197,94,.22)}
.dmy .dmy-dot.is-waiting{background:#f59e0b;box-shadow:0 0 0 3px rgba(245,158,11,.22)}
.dmy .dmy-push{margin-inline-start:auto}
.dmy .dmy-content{flex:1;min-height:0;min-width:0;display:flex;flex-direction:column;position:relative}
.dmy .dmy-status{color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:11px;overflow-wrap:anywhere}
.dmy .dmy-center{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:24px 18px;text-align:center;min-width:0;min-height:0;overflow:auto}
.dmy .dmy-card{width:min(100%,300px);display:flex;flex-direction:column;align-items:center;gap:10px;padding:20px 18px;border-radius:16px;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30)) 88%,transparent);border:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842));backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);box-shadow:0 8px 28px rgba(0,0,0,.16)}
.dmy .dmy-auth-qr{display:block;width:min(100%,192px);height:auto;padding:6px;background:white;border-radius:8px}
.dmy .dmy-center h3,.dmy .dmy-drawer h3{font-family:inherit;font-size:15px;line-height:1.35;font-weight:600;margin:0}
.dmy p{margin:0;overflow-wrap:anywhere}.dmy .dmy-note{color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:12px}
.dmy .dmy-spinner{width:24px;height:24px;border-radius:50%;border:2.5px solid var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));border-top-color:var(--dsw-alias-brand-primary,#3578ed);animation:dmy-spin .8s linear infinite}
@keyframes dmy-spin{to{transform:rotate(360deg)}}
.dmy .dmy-banner{margin:6px 8px 0;padding:8px 10px;border-radius:12px;display:flex;align-items:center;gap:7px;flex-wrap:wrap;background:color-mix(in srgb,var(--dsw-alias-bg-overlay,Canvas) 90%,transparent);border:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842));backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);z-index:3}
.dmy .dmy-body{container-type:size;flex:1;min-height:0;min-width:0;position:relative;display:flex;flex-direction:column;overflow:hidden}
.dmy .dmy-stage{flex:1;min-height:0;min-width:0;position:relative;display:flex;flex-direction:column;background:#0a0a0d;overflow:hidden}
.dmy .dmy-danmaku-layer,.dmy .dmy-dm-note{position:absolute;top:12px;left:0;right:0;z-index:2;pointer-events:none}
.dmy .dmy-danmaku-layer{container-type:inline-size;max-height:38%;overflow:hidden}
.dmy .dmy-dm-lane{height:25px;overflow:hidden;--dmy-lead:33cqw}
.dmy .dmy-dm-lane:nth-child(2){--dmy-lead:67cqw}.dmy .dmy-dm-lane:nth-child(3){--dmy-lead:15cqw}.dmy .dmy-dm-lane:nth-child(4){--dmy-lead:50cqw}
.dmy .dmy-dm-stream{display:flex;width:max-content;animation:dmy-dm-fly 8s linear infinite}
@keyframes dmy-dm-fly{from{transform:translate3d(0,0,0)}to{transform:translate3d(-50%,0,0)}}
.dmy .dmy-dm-cycle{display:flex;align-items:center;flex:none;min-width:100cqw;gap:max(36px,12cqw);padding:0 36px 0 var(--dmy-lead)}
.dmy .dmy-dm-item{flex:none;white-space:nowrap;font-size:14px;font-weight:600;line-height:25px;color:rgba(255,255,255,.94);text-shadow:0 1px 3px #111,1px 0 2px #222,-1px 0 2px #222}
.dmy .dmy-danmaku-layer.is-paused .dmy-dm-stream{animation-play-state:paused}
.dmy .dmy-dm-note{left:12px;right:auto;color:#eee;font-size:12px;text-shadow:0 1px 3px #111}
@media(prefers-reduced-motion:reduce){.dmy .dmy-dm-stream{animation:none}.dmy .dmy-dm-cycle{padding-left:8px}}
.dmy .dmy-rail-stack{display:flex;flex-direction:column;align-items:center;gap:2px;padding:0;min-width:44px;background:transparent;color:#fff}
@media(hover:hover){.dmy .dmy-rail-stack:hover:not(:disabled){background:transparent}.dmy .dmy-rail-stack:hover:not(:disabled) .dmy-rail-btn{background:rgba(255,255,255,.22)}}
.dmy .dmy-scrim{position:absolute;inset:0;z-index:4;background:rgba(0,0,0,.42);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)}
@keyframes dmy-slide-up{from{transform:translateY(100%);opacity:.5}to{transform:translateY(0);opacity:1}}
.dmy .dmy-drawer{position:absolute;left:0;right:0;bottom:0;height:62%;max-height:520px;display:flex;flex-direction:column;padding:8px 14px 14px;background:color-mix(in srgb,var(--dsw-alias-bg-overlay,Canvas) 96%,transparent);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border-top:1px solid var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));border-radius:18px 18px 0 0;overflow:hidden;box-shadow:0 -10px 30px rgba(0,0,0,.38);z-index:5;animation:dmy-slide-up .2s cubic-bezier(.22,1,.36,1)}
.dmy .dmy-grab{width:36px;height:4px;border-radius:999px;background:var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));margin:0 auto 8px;flex:none}
.dmy .dmy-drawerbar{padding-bottom:10px;border-bottom:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842))}
.dmy .dmy-count-badge{padding:1px 7px;border-radius:999px;background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30));color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:11px;font-variant-numeric:tabular-nums}
.dmy .dmy-comments{flex:1;overflow:auto;overscroll-behavior:contain;min-height:0;list-style:none;margin:0;padding:4px 0 0;user-select:text}
.dmy .dmy-comments li{padding:10px 0;border-bottom:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842));display:flex;align-items:flex-start;gap:9px}
.dmy .dmy-comments li:last-child{border-bottom:0}
.dmy .dmy-avatar{width:28px;height:28px;border-radius:50%;flex:none;display:grid;place-items:center;font-size:12px;font-weight:600;color:#fff;background:linear-gradient(135deg,#fe2c55,#ff758f)}
.dmy .dmy-comment-body{flex:1;min-width:0;display:grid;gap:3px}
.dmy .dmy-comments strong{font-size:12px;color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-weight:500}
.dmy .dmy-comments p{font-size:13px;line-height:1.5;color:var(--dsw-alias-label-primary,CanvasText)}
.dmy .dmy-screen{flex:1;min-height:0;min-width:0;position:relative;display:grid;place-items:center;overflow:hidden;cursor:pointer}
.dmy .dmy-frame{position:relative;width:100%;height:100%;display:grid;place-items:center;background:#0a0a0d;overflow:hidden}
.dmy video{display:block;width:100%;height:100%;object-fit:contain}
.dmy .dmy-play-badge{position:absolute;inset:0;margin:auto;width:54px;height:54px;border-radius:50%;display:grid;place-items:center;background:rgba(15,15,20,.56);color:#fff;backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);border:1px solid rgba(255,255,255,.18);pointer-events:none;box-shadow:0 8px 24px rgba(0,0,0,.35)}
.dmy .dmy-rail{position:absolute;right:10px;bottom:84px;z-index:3;display:flex;flex-direction:column;align-items:center;gap:10px;color:#fff}
.dmy .dmy-rail-item{display:flex;flex-direction:column;align-items:center;gap:2px}
.dmy .dmy-rail-btn{width:40px;height:40px;min-width:40px;min-height:40px;padding:0;border-radius:50%;background:rgba(18,18,24,.52);color:#fff;border:1px solid rgba(255,255,255,.14);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);box-shadow:0 4px 14px rgba(0,0,0,.28)}
@media(hover:hover){.dmy .dmy-rail-btn:hover:not(:disabled){background:rgba(255,255,255,.2)}}
.dmy .dmy-rail-btn.is-accent{background:linear-gradient(135deg,#fe2c55,#ff6a88);border-color:rgba(255,255,255,.25);box-shadow:0 4px 16px rgba(254,44,85,.4)}
.dmy .dmy-rail-btn.is-active{background:rgba(255,255,255,.22);border-color:rgba(255,255,255,.35)}
.dmy .dmy-rail-label{font-size:10px;font-weight:500;color:rgba(255,255,255,.92);text-shadow:0 1px 4px rgba(0,0,0,.75);font-variant-numeric:tabular-nums;max-width:48px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}
.dmy .dmy-overlay-bottom{position:absolute;left:0;right:0;bottom:0;z-index:2;padding:34px 62px 10px 12px;background:linear-gradient(180deg,transparent 0%,rgba(0,0,0,.45) 45%,rgba(0,0,0,.84) 100%);color:#fff;display:grid;gap:5px;pointer-events:none}
.dmy .dmy-overlay-bottom>*{pointer-events:auto}
.dmy .dmy-author{font-size:13.5px;font-weight:600;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,.6);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dmy .dmy-caption{font-size:12px;line-height:1.45;color:rgba(255,255,255,.9);text-shadow:0 1px 3px rgba(0,0,0,.6);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;user-select:text}
.dmy .dmy-share-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:2px}
.dmy .dmy-share-chip{height:26px;min-height:26px;padding:0 10px;border-radius:999px;font-size:11.5px;font-weight:600;color:#fff;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.22);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
@media(hover:hover){.dmy .dmy-share-chip:hover:not(:disabled){background:rgba(255,255,255,.26)}}
.dmy .dmy-share-status{font-size:11px;color:rgba(255,255,255,.82);text-shadow:0 1px 3px rgba(0,0,0,.7)}
.dmy .dmy-scrub{display:flex;align-items:center;gap:8px;margin-top:2px}
.dmy .dmy-range{flex:1;height:4px;appearance:none;-webkit-appearance:none;background:rgba(255,255,255,.26);border-radius:999px;cursor:pointer;margin:0}
.dmy .dmy-range::-webkit-slider-thumb{-webkit-appearance:none;width:10px;height:10px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.45)}
.dmy .dmy-time{font-size:10.5px;color:rgba(255,255,255,.8);font-variant-numeric:tabular-nums;white-space:nowrap}
.dmy .dmy-stat{color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:12px;display:inline-flex;align-items:center;gap:4px;font-variant-numeric:tabular-nums}
.dmy .dmy-push-note{flex-basis:100%;min-width:0}
.dmy .dmy-library{position:absolute;inset:43px 0 0;z-index:8;display:flex;flex-direction:column;gap:10px;padding:12px;background:var(--dsw-alias-bg-base,Canvas);overflow:hidden;user-select:text}
.dmy .dmy-library-head,.dmy .dmy-video-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.dmy .dmy-library-head strong{font-size:16px}
.dmy .dmy-library-head button{font-size:20px;line-height:1}
.dmy .dmy-library nav{display:flex;flex-wrap:wrap;gap:3px}
.dmy .dmy-library nav button{padding:4px 7px;color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));font-size:12px}
.dmy .dmy-library nav button[aria-pressed=true]{color:var(--dsw-alias-brand-text,light-dark(#225db6,#a7c9ff));background:var(--dsw-alias-interactive-bg-hover-accent,light-dark(#e7efff,#273b5a));font-weight:600}
.dmy .dmy-library-content{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
.dmy .dmy-video-row{border-bottom:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842))}
.dmy .dmy-video-row button:first-child{flex:1;min-width:0;display:grid;justify-content:stretch;text-align:left;padding:12px 6px;overflow-wrap:anywhere}
.dmy .dmy-video-row strong{font-weight:550;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dmy .dmy-video-row small,.dmy .dmy-editor small{font-size:11.5px;color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2))}
.dmy .dmy-search{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
.dmy .dmy-search input{flex:1 1 48%}
.dmy .dmy-search select{flex:1 1 42%}
.dmy :is(.dmy-search,.dmy-editor) :is(input,textarea,select){min-width:0;max-width:100%;border:1px solid var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));border-radius:8px;background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30));padding:7px 8px;color:inherit;font:inherit}
.dmy .dmy-thread{font-size:12px;overflow-wrap:anywhere}
.dmy .dmy-thread>button{padding:2px 6px;color:var(--dsw-alias-brand-text,light-dark(#225db6,#a7c9ff))}
.dmy .dmy-subcomments{border-inline-start:2px solid var(--dsw-alias-border-l2,light-dark(#d4d5da,#484b56));padding-inline-start:10px;display:grid;gap:8px}
.dmy .dmy-editor,.dmy .dmy-editor :is(fieldset,label,.dmy-files,.dmy-confirm){display:grid;gap:10px;min-width:0;max-width:100%;border:0;margin:0;padding:0;overflow-wrap:anywhere}
.dmy .dmy-editor{margin-block:8px;user-select:text}
.dmy .dmy-editor p,.dmy .dmy-editor blockquote{white-space:pre-wrap;margin:0;overflow-wrap:anywhere}
.dmy .dmy-editor blockquote,.dmy .dmy-confirm{background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30));border-radius:9px;padding:10px}
.dmy .dmy-editor .dmy-actions{justify-content:flex-start}
.dmy .dmy-preview{margin:0;min-width:0;font-size:12px}
.dmy .dmy-preview :is(video,img){display:block;width:100%;height:auto;max-height:160px;object-fit:contain;border-radius:8px;margin-bottom:4px;background:#111}
.dmy .dmy-editor textarea{resize:vertical}
.dmy .dmy-library{container-type:inline-size}
.dmy .dmy-share-chip{white-space:nowrap}
.dmy .dmy-scrub,.dmy .dmy-share-row,.dmy .dmy-range,.dmy .dmy-meta{min-width:0}
@container (max-width:290px){.dmy .dmy-share-chip{padding:0 7px;font-size:11px}.dmy .dmy-overlay-bottom{padding-left:9px;padding-right:54px}}
@container (max-height:460px){.dmy .dmy-rail{gap:5px;bottom:55px;max-height:calc(100% - 63px);overflow-y:auto;scrollbar-width:none}.dmy .dmy-rail-btn{width:34px;height:34px;min-height:34px;min-width:34px}}
.dmy .dmy-library :focus-visible{outline:2px solid var(--dsw-alias-brand-primary,#3578ed);outline-offset:-2px}
.dmy .dmy-library [role=alert]{color:var(--dsw-alias-state-error-primary,light-dark(#b1262e,#ffa1a6))}
@container (max-width:270px){.dmy .dmy-library nav button{font-size:11px;padding-inline:5px}}
.dmy .dmy-link{color:var(--dsw-alias-link,LinkText);display:inline-flex;align-items:center;gap:4px;text-decoration:none;font-weight:500}
.dmy .dmy-link:hover{text-decoration:underline}
.dmy .dmy-diagnostics{min-width:0;max-width:100%;text-align:start;font-size:11.5px;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary,light-dark(#555c68,#b2b7c2));background:var(--dsw-alias-bg-layer-1,light-dark(#f3f4f6,#292a30));padding:6px 10px;border-radius:10px;border:1px solid var(--dsw-alias-border-l1,light-dark(#e6e7eb,#363842))}
.dmy .dmy-diagnostics summary{cursor:pointer;font-weight:500}.dmy .dmy-diagnostics ul{margin:4px 0 0;padding-inline-start:16px}
.dmy .dmy-issue{color:var(--dsw-alias-state-error-primary,light-dark(#b1262e,#ffa1a6));font-size:12px;overflow-wrap:anywhere}
.dmy svg{flex:none}.dmy .dmy-actions{display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;margin-top:4px}
@media(prefers-reduced-motion:reduce){.dmy *,.dmy *::before,.dmy *::after{scroll-behavior:auto;animation:none!important;transition:none!important}}
`
    function verificationReason(t, reason) {
      if (!reason) return ''
      const key = { element: 'reasonElement', url: 'reasonUrl', title: 'reasonTitle', response: 'reasonResponse', page: 'reasonPage' }[reason.source]
      return key ? [t(key), reason.match].filter(Boolean).join(' · ') : ''
    }
    return { dictionaries: { zh, en }, css, Icon, verificationReason }
  },
})
