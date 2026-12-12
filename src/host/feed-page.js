import { visibleChallenge } from './verification.js'
import { MAX_JSON_BYTES } from './read-limits.js'

export const feedPath = /^\/aweme\/v[1-9]\d?\/web\/(?:(?:tab|module|recommend|jingxuan)\/feed|feed(?:\/(?:recommend|jingxuan))?)\/?$/

// A native <video src> expects one file with audio and video. Douyin can use
// separate DASH tracks in its own player and also offer a progressive MP4.
export function playbackSources(video) {
  const rates = Array.isArray(video.bit_rate) ? video.bit_rate : []
  const progressive = video.format === 'dash' ? rates.filter(rate => rate?.format === 'mp4' &&
    rate.is_h265 === 0 && !rate.is_drm).map(rate => rate.play_addr) : []
  return [...progressive, video.play_addr, video.playAddr, video.play_addr_h264, video.playApi, ...rates.map(rate => rate?.play_addr)]
}

// Runs in the official recommendation document. Follow the feed/route containers
// in hydration data and return only video fields used by the sidebar.
export function hydratedFeed(root, limit, sources = playbackSources) {
  const queue = [{ node: root, feed: false, depth: 0 }]
  const seen = new Set()
  const collections = /^(?:awemelist|videolist|itemlist|feedlist|recommendlist|recommendfeedlist)$/
  const feedKey = /^(?:recommend|recommended|recommendation|feed|homefeed)(?:feed|data|info|list|state|page|store|video)?$/
  const wrapper = /^(?:app|appdata|props|pageprops|state|initialstate|initialdata|data|loaderdata|routedata|root|home|main|index|video|page|store|defaultscope|\d{1,4})$/
  const route = /^(?:layout\/)?(?:\(main\)\/)?(?:index|home|recommend|jingxuan|page)(?:\/page)?$/
  const scalar = v => typeof v === 'number' || (typeof v === 'string' && /^\d{1,24}$/.test(v)) ? v : undefined
  const short = (v, n) => typeof v === 'string' ? v.slice(0, n) : ''
  const addresses = addr => {
    const source = addr?.url_list ?? addr?.urlList ?? addr
    return (Array.isArray(source) ? source.slice(0, 4) : [source]).map(v => typeof v === 'string' ? v : v?.src)
      .filter(v => typeof v === 'string' && v.startsWith('https://') && v.length <= 8192)
  }
  function videos(rows) {
    const result = [], ids = new Set()
    for (const item of rows.slice(0, 90)) {
      const row = item?.aweme_info ?? item?.awemeInfo ?? item?.aweme ?? item
      const id = row?.aweme_id ?? row?.awemeId
      if (!(typeof id === 'string' || Number.isSafeInteger(id)) || !/^\d{1,24}$/.test(id) ||
          ids.has(String(id)) || row.is_ads || row.isAds || !row.video || typeof row.video !== 'object') continue
      ids.add(String(id))
      const video = row.video, author = row.author ?? row.authorInfo, stats = row.statistics ?? row.stats
      const media = sources(video).slice(0, 8)
      result.push({ aweme_id: String(id), desc: short(row.desc || row.title, 1000),
        author: { sec_uid: short(author?.sec_uid || author?.secUid, 192), uid: scalar(author?.uid), nickname: short(author?.nickname, 128) },
        statistics: { digg_count: scalar(stats?.digg_count ?? stats?.diggCount), comment_count: scalar(stats?.comment_count ?? stats?.commentCount),
          share_count: scalar(stats?.share_count ?? stats?.shareCount) },
        video: { duration: scalar(video.duration ?? row.duration), play_addr: addresses(media[0]),
          bit_rate: media.slice(1).map(address => ({ play_addr: addresses(address) })),
          cover: [video.cover, video.origin_cover, video.originCover, video.coverUrl].flatMap(addresses).slice(0, 2) } })
      if (result.length === limit) break
    }
    return result
  }
  for (let i = 0; i < queue.length; i++) {
    const { node, feed, depth } = queue[i]
    if (!node || typeof node !== 'object' || seen.has(node) || depth > 9) continue
    seen.add(node)
    for (const key of Object.keys(node).slice(0, 80)) {
      const name = key.toLowerCase().replace(/[_-]/g, '')
      const section = feedKey.test(name)
      const list = collections.test(name) || (feed && /^(?:items|list|data|videos)$/.test(name))
      if (!list && !section && !wrapper.test(name) && !route.test(key)) continue
      const child = Object.getOwnPropertyDescriptor(node, key)?.value
      if ((list || section) && Array.isArray(child)) {
        const rows = videos(child)
        if (rows.length) return rows
      } else if (child && typeof child === 'object' && !Array.isArray(child) && queue.length < 256) {
        queue.push({ node: child, feed: feed || section || collections.test(name), depth: depth + 1 })
      }
    }
  }
  return []
}

function inspectFeedDocument(access, fromState, sources, options) {
  const official = ['https://www.douyin.com', 'https://douyin.com'].includes(location.origin)
  const gate = access(true)
  const info = { pageUrl: location.protocol === 'about:' ? 'about:blank' : location.origin + location.pathname,
    pageTitle: official ? document.title.slice(0, 100) : '', visibility: document.visibilityState, gate: gate?.kind, reason: gate?.reason }
  if (options.displayed) {
    const denied = [401, 403, 429]
    info.httpStatus = performance.getEntriesByType('navigation')[0]?.responseStatus
    if (official && !denied.includes(info.httpStatus)) {
      const route = new RegExp(options.feedRoute)
      const last = performance.getEntriesByType('resource').findLast(entry => {
        const url = URL.parse(entry.name)
        return url && ['https://www.douyin.com', 'https://douyin.com'].includes(url.origin) && route.test(url.pathname)
      })
      if (last && denied.includes(last.responseStatus)) info.httpStatus = last.responseStatus
    }
    if (denied.includes(info.httpStatus)) return info
  }
  if (info.gate || !options.collect || !official || !/^\/(?:recommend\/?|jingxuan\/?)?$/.test(location.pathname)) return info
  if (options.scanState) {
    let scratch
    for (const id of ['RENDER_DATA', '__NEXT_DATA__', '__MODERN_ROUTER_DATA__', '__UNIVERSAL_DATA_FOR_REHYDRATION__']) {
      const script = document.getElementById(id)
      if (script?.tagName !== 'SCRIPT') continue
      let json = script.textContent.trim()
      const encoded = /^%(?:7b|5b)/i.test(json)
      if (!json || json.length > options.maxStateBytes * (encoded ? 3 : 1)) continue
      try {
        if (encoded) json = decodeURIComponent(json)
        // A UTF-16 code unit takes at most three UTF-8 bytes. Small scripts
        // need no measuring buffer; only the projected video rows cross CDP.
        if (json.length > options.maxStateBytes) continue
        if (json.length > options.maxStateBytes / 3) {
          scratch ??= new Uint8Array(options.maxStateBytes)
          if (new TextEncoder().encodeInto(json, scratch).read < json.length) continue
        }
        const rows = fromState(JSON.parse(json), options.limit, sources)
        if (rows.length) return { ...info, rows }
      } catch { /* A different hydration format can still have rendered cards. */ }
    }
    for (const key of ['_ROUTER_DATA', '__INITIAL_STATE__']) {
      const root = Object.getOwnPropertyDescriptor(window, key)?.value
      const rows = fromState(root, options.limit, sources)
      if (rows.length) return { ...info, rows }
    }
  }

  const visible = el => {
    if (!el?.getClientRects().length || getComputedStyle(el).visibility !== 'visible') return false
    if (!options.displayed) return true
    if (el.closest('[hidden],[inert],[aria-hidden="true"]') ||
        el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false
    const rect = el.getBoundingClientRect()
    const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right)
    const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom)
    return left < right && top < bottom && el.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
  }
  const cards = document.querySelectorAll('[data-e2e="feed-active-video"],[data-e2e="feed-item"],[data-e2e="feed-video"],' +
    '[data-e2e="feed-slide-list"] [data-aweme-id],[data-e2e="feed-slide-list"] [data-e2e-vid],' +
    '[data-e2e="recommend-list"] a[href*="/video/"],[data-e2e="recommend-list"] a[href*="modal_id="],' +
    'main a[href*="/video/"],main a[href*="modal_id="]')
  const rows = [], ids = new Set()
  for (const node of Array.from(cards).slice(0, 90)) {
    if (!visible(node) || node.closest('aside,nav,[role="navigation"],[data-e2e="advertisement"]')) continue
    const anchor = node.matches('a')
    const card = anchor ? node.closest('li,article,[data-aweme-id],[data-e2e-vid]') || node : node
    if (anchor && !card.querySelector('img,video')) continue
    const link = anchor ? node : card.querySelector('a[href*="/video/"],a[href*="modal_id="]')
    const href = link && URL.parse(link.href)
    const linkId = href && ['https://www.douyin.com', 'https://douyin.com'].includes(href.origin) && (href.pathname.match(/^\/video\/(\d{1,24})\/?$/)?.[1] ||
      (/^\/(?:jingxuan\/?)?$/.test(href.pathname) && href.searchParams.get('modal_id')))
    const activeId = card.matches('[data-e2e="feed-active-video"]') && new URLSearchParams(location.search).get('modal_id')
    const id = card.getAttribute('data-aweme-id') || card.getAttribute('data-e2e-vid') || linkId || activeId
    if (!id || !/^\d{1,24}$/.test(id) || ids.has(id)) continue
    ids.add(id)
    const video = card.querySelector('video'), image = card.querySelector('img')
    const title = card.querySelector('[data-e2e="video-desc"],[data-e2e="feed-video-desc"]')?.textContent || link?.title || image?.alt || ''
    const nick = card.querySelector('[data-e2e="video-author-name"],[data-e2e="feed-author-name"],a[href^="/user/"]')?.textContent || ''
    rows.push({ aweme_id: id, desc: title.trim().slice(0, 1000), author: { nickname: nick.trim().slice(0, 128) },
      video: { duration: Number.isFinite(video?.duration) ? Math.round(video.duration * 1000) : null,
        play_addr: [video?.currentSrc, video?.src, video?.querySelector('source')?.src].filter(v => v?.startsWith('https://') && v.length <= 8192),
        cover: [video?.poster, image?.currentSrc].filter(v => v?.startsWith('https://') && v.length <= 8192) } })
    if (rows.length >= options.limit) break
  }
  if (rows.length) return { ...info, rows }
  if (!options.trigger || document.hidden || document.readyState === 'loading' ||
      [...document.querySelectorAll('[role="dialog"],[aria-modal="true"]')].some(visible)) return info

  // One ordinary navigation gesture in this temporary tab. Do not click
  // generic controls, sign-in prompts or verification dialogs.
  const tab = [...document.querySelectorAll('nav a[href],[role="tablist"] a[href]')].find(el => {
    const url = URL.parse(el.href)
    return visible(el) && el.textContent.trim() === '推荐' && !el.hasAttribute('download') && (!el.target || el.target === '_self') &&
      el.getAttribute('aria-selected') !== 'true' && !el.hasAttribute('aria-current') && url?.origin === location.origin &&
      (url.href !== location.href || el.getAttribute('aria-selected') === 'false') &&
      !url.hash && (url.pathname === '/recommend' && !url.search || url.pathname === '/' && url.search === '?recommend=1')
  })
  if (tab) { tab.click(); return { ...info, trigger: 'recommend-tab' } }
  const viewport = document.querySelector('[data-e2e="feed-slide-list"],[data-e2e="recommend-list"],[role="feed"],main') || document.scrollingElement
  if (!visible(viewport)) return info
  const rect = viewport.getBoundingClientRect()
  const x = Math.floor((Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2)
  const y = Math.floor((Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2)
  return viewport.contains(document.elementFromPoint(x, y)) ? { ...info, wheel: { x, y } } : info
}

export function feedReader(limit, parseFeed) {
  let triggered = false, nextStateScan = 0
  return async (page, signal, { collect, elapsed, displayed = false }) => {
    // Give the normal API first chance to supply playable CDN addresses.
    const read = collect && (displayed || elapsed >= 600)
    const options = { limit, displayed, maxStateBytes: MAX_JSON_BYTES, feedRoute: displayed ? feedPath.source : undefined,
      collect: read, scanState: read && !displayed && elapsed >= nextStateScan,
      trigger: read && !displayed && !triggered && elapsed >= 1800 }
    const expression = '(' + inspectFeedDocument + ')(' + visibleChallenge + ',' + hydratedFeed + ',' + playbackSources + ',' + JSON.stringify(options) + ')'
    const info = await page.evaluate(expression, signal)
    if (!info || typeof info !== 'object') return {}
    if (options.scanState) nextStateScan = elapsed + 1800
    if (options.trigger && (info.trigger || info.wheel)) {
      triggered = true
      if (info.wheel) {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...info.wheel, deltaX: 0, deltaY: 520 }, signal)
        info.trigger = 'scroll'
      }
    }
    if (Array.isArray(info.rows) && info.rows.length) {
      const items = parseFeed({ aweme_list: info.rows }, limit)
      if (items.length && (displayed || elapsed >= 3600 || items.some(item => item.videoUrl))) info.value = { items }
    }
    return info
  }
}
