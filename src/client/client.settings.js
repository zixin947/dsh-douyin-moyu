window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react')
    const { createElement: h, useEffect, useRef, useState, useSyncExternalStore } = React
    const defaults = { executablePath: '', directDouyin: false, companionDefault: true, allowInteractions: false, allowPublishing: false }
    const zh = {
      settingsTab: '抖音摸鱼', settingsSummary: '浏览器、播放偏好与账号互动', configSection: '浏览器与播放',
      browserPath: '浏览器可执行文件', automatic: '留空自动查找 Chrome 或 Edge', pathHint: '使用绝对路径。下次浏览器操作使用新路径。',
      directDouyin: '仅本插件直连抖音', directHint: '使用 Mac 默认网卡和该网络分配的 DNS，抖音将看到本机网络的出口地址。仅影响插件的网页、视频和官方 CLI。',
      companionDefault: '新打开的播放器跟随会话', allowInteractions: '允许大肥鱼申请账号互动',
      interactionRisk: '点赞、收藏、评论和回复会改变账号内容。大肥鱼操作需单次批准，侧栏回复由你确认。',
      allowPublishing: '允许视频投稿', publishRisk: '可在视频库中选择自己的文件。上传和投稿分别确认。',
      websiteAccount: '抖音网页账号', cleanupIssue: '最近一次窗口清理异常',
      save: '保存设置', saved: '设置已保存', conflict: '保存未生效，已重新读取当前配置。请核对路径和最新值。',
      readOnly: '此处无法写入当前 DSH 配置。', busy: '处理中…', diagnostics: '运行状态', refresh: '刷新状态',
      executable: '可用浏览器', activeExecutable: '当前进程', profile: '独立 Profile', pendingProfile: '首次启动时创建',
      mode: '浏览器模式', stopped: '未运行', headed: '前台窗口', headless: '后台运行', background: '后台运行', lastDisconnect: '最近意外断线',
      privacyKey: '老板键', noKey: '未绑定快捷键', concealed: '画面已隐藏', revealed: '隐藏已关闭',
      authDiagnostic: '检查登录状态', authenticated: '已登录', login_required: '需要登录', unknown: '登录状态待确认',
      cliAuth: '抖音开放 CLI 授权',
      prefSection: '显示偏好备份', prefHint: '备份抖音网页的屏幕宽高设置。', exportPrefs: '导出偏好', importPrefs: '恢复偏好',
      processed: '已处理的偏好项', operationFailed: '操作未完成', invalidPath: '请填写绝对路径，或留空自动查找。',
    }
    const en = {
      settingsTab: 'Douyin', settingsSummary: 'Browser, playback and account preferences', configSection: 'Browser and playback',
      browserPath: 'Browser executable', automatic: 'Leave empty to find Chrome or Edge', pathHint: 'Use an absolute path. The next browser operation uses this path.',
      directDouyin: 'Connect directly to Douyin in this plugin', directHint: 'Use the default Mac interface and its assigned DNS. Douyin will see your network’s public address. Applies to this plugin’s browser, video streams and official CLI only.',
      companionDefault: 'Follow the session in new players', allowInteractions: 'Allow the agent to request account actions',
      interactionRisk: 'Likes, favorites, comments and replies affect your account. Confirm each action separately.',
      allowPublishing: 'Enable video publishing', publishRisk: 'Select your own files in the library. Confirm upload and posting separately.',
      websiteAccount: 'Website account', cleanupIssue: 'Last window cleanup issue',
      save: 'Save settings', saved: 'Settings saved', conflict: 'The settings were refreshed. Check the path and current values before saving again.',
      readOnly: 'This DSH configuration is read-only here.', busy: 'Working…', diagnostics: 'Runtime status', refresh: 'Refresh status',
      executable: 'Available browser', activeExecutable: 'Current executable', profile: 'Dedicated profile', pendingProfile: 'Created on first launch',
      mode: 'Browser mode', stopped: 'Stopped', headed: 'Window open', headless: 'Background', background: 'Background', lastDisconnect: 'Last unexpected disconnect',
      privacyKey: 'Privacy shortcut', noKey: 'Unbound', concealed: 'Video hidden', revealed: 'Privacy mode off',
      authDiagnostic: 'Check sign-in', authenticated: 'Signed in', login_required: 'Sign-in required', unknown: 'Sign-in unknown',
      cliAuth: 'Douyin Open CLI authorization',
      prefSection: 'Display preference backup', prefHint: 'Backs up the screen dimensions used by the Douyin website.', exportPrefs: 'Export preferences', importPrefs: 'Restore preferences',
      processed: 'Preferences processed', operationFailed: 'Operation unsuccessful', invalidPath: 'Enter an absolute path or leave empty.',
    }
    const css = `
.dmy-settings{display:grid;gap:20px;max-width:42rem;min-width:0;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.dmy-settings fieldset,.dmy-settings section{display:grid;gap:9px;margin:0;padding:0 0 15px;border:0;border-bottom:1px solid var(--dsw-alias-border-l1);min-width:0}
.dmy-settings h3,.dmy-settings legend{font:inherit;font-size:14px;font-weight:600;margin:0 0 5px;padding:0}
.dmy-settings label{display:flex;gap:8px;align-items:center}.dmy-settings .dmy-path{display:grid;gap:5px}
.dmy-settings input[type=text]{width:100%;min-width:0;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:inherit;background:var(--dsw-alias-bg-base);padding:7px 9px;font:inherit}
.dmy-settings input[type=checkbox]{accent-color:var(--dsw-alias-brand-primary)}.dmy-settings p,.dmy-settings dl{margin:0}
.dmy-settings small,.dmy-settings dt{color:var(--dsw-alias-label-secondary)}.dmy-settings dt{font-weight:500}
.dmy-settings dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:5px 12px}.dmy-settings dd{margin:0;overflow-wrap:anywhere}
.dmy-settings .dmy-buttons{display:flex;gap:6px;flex-wrap:wrap}.dmy-settings button{font:inherit;cursor:pointer;justify-self:start;padding:5px 10px;color:inherit;background:var(--dsw-alias-bg-base);border:1px solid var(--dsw-alias-border-l2);border-radius:6px}
.dmy-settings button:disabled{opacity:.5;cursor:default}.dmy-settings :focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
`
    function edits(values, original) {
      return Object.keys(defaults).filter(key => values[key] !== original[key]).map(key =>
        key === 'executablePath' && !values[key] ? { op: 'unset', path: [key] } :
          { op: 'set', path: [key], value: values[key] })
    }

    function makeSettings({ call, privacy, shortcuts, verificationReason }) {
      function Page({ form, t }) {
        const state = form?.state
        const [draft, setDraft] = useState(null)
        const [data, setData] = useState(null)
        const [login, setLogin] = useState(null)
        const [accounts, setAccounts] = useState(null)
        const [feedback, setFeedback] = useState('')
        const [busy, setBusy] = useState(false)
        const active = useRef(null)
        const conceal = useSyncExternalStore(privacy.subscribe, privacy.snapshot)
        const key = useSyncExternalStore(fn => shortcuts.subscribe(fn),
          () => shortcuts.getSnapshot().find(s => s.id === 'douyin-moyu.privacy')?.aria || '')
        const original = { ...defaults, ...state?.value }
        const values = draft?.values ?? original
        const editable = state?.status === 'ready' && state.writable && !busy
        const ops = draft ? edits(values, draft.original) : []
        const patch = (key, value) => {
          setFeedback('')
          setDraft({ revision: draft?.revision ?? state.revision, original: draft?.original ?? original, values: { ...values, [key]: value } })
        }
        const actions = (label, onClick, disabled = busy) => h('button', { type: 'button', onClick, disabled }, t(label))
        async function run(work) {
          active.current?.abort()
          const ctl = new AbortController()
          active.current = ctl
          setBusy(true)
          setFeedback('')
          try { await work(ctl.signal) } catch (error) {
            if (!ctl.signal.aborted) {
              setFeedback(error.message || t('operationFailed'))
              if (error.details?.id || error.code === 'moyu/verification-changed') {
                setData(old => ({ ...old, verification: error.details?.id ? error.details : null }))
              }
            }
          } finally {
            if (!ctl.signal.aborted) setBusy(false)
          }
        }
        async function refresh(signal) {
          const diagnostics = await call('settings/status', {}, signal)
          signal.throwIfAborted()
          setData(diagnostics)
        }
        useEffect(() => {
          void run(refresh)
          return () => active.current?.abort()
        }, [])
        function save() {
          const path = values.executablePath
          if (path && (!/^(?:\/|[a-z]:[\\/]|\\\\[^\\]+)/i.test(path) || /[\x00-\x1f]/.test(path))) {
            setFeedback(t('invalidPath'))
            return
          }
          void run(async signal => {
            const ok = await form.mutate(ops, draft.revision)
            signal.throwIfAborted()
            setDraft(null)
            setFeedback(t(ok ? 'saved' : 'conflict'))
            await refresh(signal)
          })
        }
        const toggle = (key, hint) => h(React.Fragment, null,
          h('label', null, h('input', { type: 'checkbox', name: key, checked: values[key], onChange: e => patch(key, e.target.checked) }), t(key)),
          hint && h('small', null, t(hint)))
        const row = (label, value) => value && h(React.Fragment, null, h('dt', null, t(label)), h('dd', null, value))
        const checkLogin = async signal => {
          setLogin(null)
          setAccounts(null)
          const value = await call('auth/status', {}, signal)
          setLogin(t(value.status) + (value.user?.nickname ? ' · ' + value.user.nickname : ''))
          await refresh(signal)
        }
        const checkAccounts = async signal => {
          setAccounts(null)
          const result = await call('account/status', {}, signal)
          signal.throwIfAborted()
          setAccounts(result)
          await refresh(signal)
        }
        const verify = finish => run(async signal => {
          try { await call(finish ? 'browser/verify/finish' : 'browser/verify', { id: data.verification.id }, signal) }
          catch (error) { if (error.code !== 'moyu/verification-changed' || error.details?.id) throw error }
          if (finish) setData(old => ({ ...old, verification: null }))
          await refresh(signal)
        })
        const backup = endpoint => run(async signal => {
          const result = await call('preferences/' + endpoint, {}, signal)
          setFeedback(t('processed') + ' · ' + result.count)
          await refresh(signal)
        })
        return h('div', { className: 'dmy-settings' }, h('style', null, css),
          h('fieldset', { disabled: !editable }, h('legend', null, t('configSection')),
            h('label', { className: 'dmy-path' }, t('browserPath'), h('input', { type: 'text', name: 'executablePath',
              value: values.executablePath, placeholder: t('automatic'), onChange: e => patch('executablePath', e.target.value) })),
            h('small', null, t('pathHint')), data?.directAvailable && toggle('directDouyin', 'directHint'),
            toggle('companionDefault'), toggle('allowInteractions', 'interactionRisk'),
            toggle('allowPublishing', 'publishRisk'),
            actions('save', save, !ops.length || !editable)),
          !state?.writable && h('small', null, t(state?.status === 'loading' ? 'busy' : 'readOnly')),
          h('section', null, h('h3', null, t('diagnostics')),
            h('dl', null, row('mode', data?.mode && t(data.mode)), row('executable', data?.executable || data?.browserError),
              row('activeExecutable', data?.activeExecutable),
              row('profile', data?.profilePath && data.profilePath + (data.profileExists ? '' : ' · ' + t('pendingProfile'))),
              row('lastDisconnect', data?.lastDisconnect && new Date(data.lastDisconnect).toLocaleString()),
              row('cleanupIssue', data?.lastCleanupIssue),
              row('privacyKey', (key || t('noKey')) + ' · ' + t(conceal ? 'concealed' : 'revealed')), row('cliAuth', accounts?.cli || login),
              row('websiteAccount', accounts?.website)),
            h('div', { className: 'dmy-buttons' }, actions('refresh', () => run(refresh)), actions('authDiagnostic', () => run(checkLogin)),
              actions('accountPair', () => run(checkAccounts))),
            data?.verification && h(React.Fragment, null,
              h('small', null, verificationReason(t, data.verification.reason)),
              h('div', { className: 'dmy-buttons' }, data.verification.opened && actions('verifyFinish', () => verify(true)),
                actions(data.verification.opened ? 'verifyReturn' : 'verifyOpen', () => verify(false))))),
          h('section', null, h('h3', null, t('prefSection')), h('small', null, t('prefHint')),
            h('div', { className: 'dmy-buttons' }, actions('exportPrefs', () => backup('export')), actions('importPrefs', () => backup('import')))),
          h('p', { role: 'status' }, busy ? t('busy') : feedback))
      }
      return {
        Row: props => props.view === 'summary' ? props.t('settingsSummary') : h(Page, props),
        tab(source) {
          return function Tab({ t }) {
            const state = useSyncExternalStore(fn => source.subscribe(fn), () => source.getSnapshot())
            return h(Page, { t, form: { state, mutate: (ops, revision) => source.mutate(ops, revision) } })
          }
        },
      }
    }
    return { dictionaries: { en, zh }, makeSettings, edits }
  },
})
