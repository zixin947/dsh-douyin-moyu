window.__ModuleLoader__.load({
  id: 'dsh-douyin-moyu',
  chunk: 'client.library.js',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const zh = {
      library: '视频库', closeLibrary: '关闭视频库', recent: '最近看过', queue: '待看', favorites: '收藏', liked: '喜欢', history: '抖音历史',
      search: '搜索', published: '我的作品', keyword: '搜索抖音视频', relevance: '综合排序', newest: '最新发布',
      popular: '最多点赞', anytime: '全部时间', today: '一天内', week: '七天内', halfYear: '半年内', more: '加载更多',
      emptyList: '暂无内容', resume: '继续观看', segment: '看这段', retryCli: '重试连接', continueWeb: '先看推荐',
      webSearch: '结果来自抖音网页', webOnly: '登录抖音开放 CLI 后可看评论和弹幕', closedLater: '窗口暂时无法关闭，请再试一次。',
      searchSort: '排序', searchPeriod: '发布时间', loading: '读取中…', recentAgent: '大肥鱼点评', accountPair: '查看账号',
      watchDay: '观看日期', clearDate: '全部日期',
    }
    const en = {
      library: 'Library', closeLibrary: 'Close library', recent: 'Recent', queue: 'Watch later', favorites: 'Favorites', liked: 'Likes', history: 'Douyin history',
      search: 'Search', published: 'My posts', keyword: 'Search Douyin videos', relevance: 'Relevance', newest: 'Newest',
      popular: 'Most liked', anytime: 'Any time', today: 'One day', week: 'One week', halfYear: 'Six months', more: 'Load more',
      emptyList: 'Nothing here yet', resume: 'Continue watching', segment: 'This moment', retryCli: 'Reconnect', continueWeb: 'Watch the feed',
      webSearch: 'Results from Douyin web', webOnly: 'Authorize Douyin Open CLI for comments and danmaku', closedLater: 'Unable to close the window. Try again.',
      searchSort: 'Sort', searchPeriod: 'Published', loading: 'Loading…', recentAgent: 'Agent review', accountPair: 'Show accounts',
      watchDay: 'Watch date', clearDate: 'All dates',
    }
    const types = ['recent', 'queue', 'search', 'favorites', 'likes', 'history', 'published', 'publish']

    function Library({ player, sessionId, binding, t, call, onClose, queue, actions, formatTime, initial }) {
      const [source, setSource] = useState(initial)
      const [keyword, setKeyword] = useState('')
      const [sort, setSort] = useState(0)
      const [days, setDays] = useState(0)
      const [day, setDay] = useState('')
      const [result, setResult] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [identity, setIdentity] = useState('')
      const search = useRef(null)
      const close = useRef(null)
      const posting = source === 'publish'
      const local = source === 'recent'
      const waiting = source === 'queue'
      const searching = source === 'search'
      function load(next) {
        if (searching && !keyword.trim()) return
        const method = local ? 'history/list' : 'catalog/list'
        const params = local ? { sessionId, limit: 50, day: day || undefined, ...next } : { source, ...next,
          ...(searching ? { keyword: keyword.trim(), sort, days } : {}) }
        setError('')
        setBusy(true)
        if (!next) setResult(null)
        void player.request('catalog', method, params, {}, page => {
          const rows = next ? [...result.items, ...page.items] : page.items
          const unique = new Map()
          for (const row of rows) {
            if (local && row.watchedAt == null) continue
            const key = local ? row.viewId : row.awemeId
            if (!unique.has(key)) unique.set(key, row)
          }
          setResult({ ...page, items: [...unique.values()] })
          setBusy(false)
        }, (message, cause) => {
          setError(message || t('operationFailed'))
          setBusy(false)
          if (cause?.code === 'moyu/cli-auth-required') player.cliError(cause)
        })
      }

      useEffect(() => {
        setResult(null)
        setBusy(false)
        setError('')
        if (!posting && !waiting && !searching) load()
        if (searching) search.current?.focus()
        else close.current?.focus()
        return () => {
          player.cancel('catalog')
          player.cancel('resume')
        }
      }, [source, day])
      useEffect(() => {
        if (!['likes', 'favorites', 'history', 'published'].includes(source)) return
        const controller = new AbortController()
        setIdentity('')
        void call('account/cli', {}, controller.signal).then(account => {
          if (!controller.signal.aborted) setIdentity(account.label)
        }).catch(() => {})
        return () => controller.abort()
      }, [source])
      function choose(row) {
        if (waiting) {
          player.acceptPush(sessionId, row)
          onClose()
        } else if (local) {
          setBusy(true)
          void player.request('resume', 'history/resume', { sessionId, viewId: row.viewId }, {}, clip => {
            player.openClip(clip)
            onClose()
          }, message => { setBusy(false); setError(message) })
        } else {
          player.openClip(row)
          onClose()
        }
      }
      function reset() {
        player.cancel('catalog')
        setResult(null)
        setError('')
        setBusy(false)
      }
      function filter(label, value, setValue, values) {
        return h('select', { value, 'aria-label': t(label), onChange: e => { reset(); setValue(Number(e.target.value)) } },
          ...values.map(([n, name]) => h('option', { value: n, key: n }, t(name))))
      }
      const items = waiting ? queue : result?.items
      return h('section', { className: 'dmy-library', role: 'dialog', 'aria-label': t('library') },
        h('div', { className: 'dmy-library-head' },
          h('strong', null, t('library')),
          h('button', { type: 'button', ref: close, 'aria-label': t('closeLibrary'), onClick: onClose }, '×')),
        h('nav', { 'aria-label': t('library') }, ...types.map(key => h('button', {
          type: 'button', key, 'aria-pressed': key === source, onClick: () => setSource(key),
        }, t(key === 'likes' ? 'liked' : key), key === 'queue' && queue.length ? ' · ' + queue.length : null))),
        searching && h('form', { className: 'dmy-search', onSubmit: e => { e.preventDefault(); load() } },
          h('input', { type: 'search', ref: search, placeholder: t('keyword'), 'aria-label': t('keyword'), maxLength: 80, value: keyword,
            onChange: e => { reset(); setKeyword(e.target.value) } }),
          h('button', { type: 'submit', className: 'dmy-primary', disabled: !keyword.trim() || busy }, t('search')),
          filter('searchSort', sort, setSort, [[0, 'relevance'], [1, 'popular'], [2, 'newest']]),
          filter('searchPeriod', days, setDays, [[0, 'anytime'], [1, 'today'], [7, 'week'], [180, 'halfYear']])),
        local && h('div', { className: 'dmy-search' },
          h('input', { type: 'date', value: day, 'aria-label': t('watchDay'), onChange: event => setDay(event.target.value) }),
          day && h('button', { type: 'button', onClick: () => setDay('') }, t('clearDate'))),
        h('div', { className: 'dmy-library-content', key: source },
          posting && h(actions.Composer, { call, player, sessionId, binding, t }),
          ['likes', 'favorites', 'history', 'published'].includes(source) && identity && h('p', { className: 'dmy-note' }, identity),
          result?.source === 'website' && h('p', { className: 'dmy-note' }, t('webSearch')),
          items?.map(row => {
            const clip = waiting ? row.clip : row
            const author = typeof clip.author === 'string' ? clip.author : clip.author?.nickname
            return h('div', { className: 'dmy-video-row', key: waiting ? row.id : row.viewId || clip.awemeId },
              h('button', { type: 'button', disabled: busy, onClick: () => choose(row) },
                h('strong', null, clip.title || clip.desc || clip.awemeId),
                h('small', null, [author && '@' + author, local && new Date(row.watchedAt).toLocaleString(),
                  row.positionMs > 0 && t('resume') + ' ' + formatTime(row.positionMs / 1000)].filter(Boolean).join(' · ')),
                row.reason && h('span', null, row.reason),
                row.review && h('span', null, t('recentAgent') + ' · ' + row.review)),
              waiting && h('button', { type: 'button', onClick: () => player.dismissPush(sessionId, row) }, t('dismiss')))
          }),
          !busy && !error && items?.length === 0 && h('p', { className: 'dmy-note' }, t('emptyList')),
          busy && h('p', { role: 'status' }, t('loading')),
          error && h('p', { role: 'alert' }, error),
          !busy && (error || result?.next) && h('button', { type: 'button', className: 'dmy-ghost',
            onClick: () => load(result?.next) }, t(error ? 'retry' : 'more'))))
    }
    return { Library, dictionaries: { en, zh } }
  },
})
