import { MoyuError } from './errors.js'
import { ORIGIN, pollPage, readPageData } from './page-data.js'
import { isMediaUrl } from './proxy.js'
import { feedPath, feedReader, playbackSources } from './feed-page.js'
import { renderedComments } from './comment-page.js'

function text(value) {
  return typeof value === 'string' ? value : ''
}

function count(value) {
  if (value == null || value === '' || (typeof value !== 'number' && typeof value !== 'string')) return null
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 0 ? n : null
}

function idText(value) {
  return typeof value === 'string' || Number.isSafeInteger(value) ? String(value) : ''
}

export const validAwemeId = value => typeof value === 'string' && /^\d{1,24}$/.test(value)

function author(user) {
  return { id: idText(user?.sec_uid || user?.uid || user?.secUid), nickname: text(user?.nickname) }
}

function urls(address) {
  if (typeof address === 'string') return [address]
  const items = Array.isArray(address) ? address : address?.url_list || address?.urlList || []
  return Array.isArray(items) ? items.map(item => typeof item === 'string' ? item : item?.src).filter(Boolean) : []
}

function coverUrl(raw) {
  const url = typeof raw === 'string' ? URL.parse(raw) : null
  return url?.protocol === 'https:' && !url.username && !url.password && !url.port &&
    ['douyinpic.com', 'byteimg.com', 'douyin.com', 'douyinstatic.com'].some(d => url.hostname === d || url.hostname.endsWith('.' + d))
}

function siteOk(json) {
  if (json?.status_code != null && json.status_code !== 0 && json.status_code !== '0') {
    throw new MoyuError('site-rejected', '抖音未提供此次请求的数据。')
  }
}

export function parseFeed(json, limit = 20) {
  siteOk(json)
  const payload = json?.data
  const rows = json?.aweme_list ?? json?.awemeList ?? payload?.aweme_list ?? payload?.awemeList ??
    (Array.isArray(payload) ? payload : undefined)
  if (!rows && ((json?.aweme_list === null && json.has_more === 0) || (payload?.aweme_list === null && payload.has_more === 0))) return []
  if (!Array.isArray(rows)) throw new MoyuError('page-format', '推荐流数据格式无法识别。')
  const seen = new Set()
  const items = []
  for (const item of rows) {
    const row = item?.aweme_info ?? item?.awemeInfo ?? item?.aweme ?? item
    const id = idText(row?.aweme_id ?? row?.awemeId)
    if (!validAwemeId(id) || seen.has(id) || row.is_ads || row.isAds || !row.video) continue
    const video = row.video
    const videoUrl = playbackSources(video).flatMap(urls).find(isMediaUrl) || null
    const cover = [video.cover, video.origin_cover, video.dynamic_cover, video.originCover, video.coverUrl].flatMap(urls).find(coverUrl) || null
    const desc = text(row.desc) || text(row.title)
    const stat = row.statistics ?? row.stats ?? {}
    items.push({
      id, awemeId: id, desc, title: desc, author: author(row.author || row.authorInfo),
      stats: {
        digg: count(stat.digg_count ?? stat.diggCount), comment: count(stat.comment_count ?? stat.commentCount),
        share: count(stat.share_count ?? stat.shareCount),
      },
      videoUrl, coverUrl: cover, duration: count(video.duration ?? row.duration),
      watchUrl: ORIGIN + '/video/' + id,
    })
    seen.add(id)
    if (items.length >= limit) break
  }
  return items
}

export function parseComments(json, awemeId, limit = 20) {
  siteOk(json)
  const rows = json?.comments ?? json?.data?.comments
  if (json?.comments === null && json.has_more === 0) return []
  if (!Array.isArray(rows)) throw new MoyuError('page-format', '评论数据格式无法识别。')
  const seen = new Set()
  const items = []
  for (const row of rows) {
    const id = idText(row?.cid)
    if (!id || seen.has(id) || !text(row.text) || (row.aweme_id != null && idText(row.aweme_id) !== awemeId)) continue
    seen.add(id)
    items.push({ id, text: row.text, author: author(row.user), digg: count(row.digg_count) })
  }
  return items.sort((a, b) => (b.digg ?? -1) - (a.digg ?? -1)).slice(0, limit)
}

export function getFeed(page, limit, signal, displayedFeed = false) {
  return readPageData(page, {
    url: ORIGIN + '/?recommend=1',
    matches: url => feedPath.test(url.pathname),
    inspectDocument: feedReader(limit, parseFeed), displayedFeed,
    timeoutMs: 18_000,
    select: json => ({ items: parseFeed(json, limit) }),
  }, signal)
}

export function parseSearch(json, limit) {
  siteOk(json)
  if (Array.isArray(json?.aweme_list)) return parseFeed(json, limit)
  const rows = Array.isArray(json?.data) ? json.data : json?.data?.data
  if (json?.data === null && json.has_more === 0) return []
  if (!Array.isArray(rows)) throw new MoyuError('page-format', '搜索结果格式无法识别。')
  return parseFeed({ aweme_list: rows.map(row => row?.aweme_info ?? row?.aweme ?? row) }, limit)
}

export function searchTerm(keyword) {
  if (typeof keyword !== 'string' || !keyword.trim() || keyword.trim().length > 80 ||
      /[\x00-\x1f\x7f]/.test(keyword) || /^\.{1,2}$/.test(keyword.trim())) throw new MoyuError('invalid-input', '搜索关键词需要 1 到 80 字。')
  return keyword.trim()
}

export function searchVideos(page, keyword, limit, signal) {
  const term = searchTerm(keyword)
  return readPageData(page, {
    url: ORIGIN + '/search/' + encodeURIComponent(term) + '?type=video',
    matches: url => ['/aweme/v1/web/search/item/', '/aweme/v1/web/general/search/single/'].includes(url.pathname) &&
      (!url.searchParams.has('keyword') || url.searchParams.get('keyword') === term),
    select: json => ({ items: parseSearch(json, limit) }),
  }, signal)
}

export function videoDetail(page, id, signal) {
  if (!validAwemeId(id)) throw new MoyuError('invalid-input', '视频 ID 无效。')
  return readPageData(page, {
    url: ORIGIN + '/video/' + id,
    matches: url => url.pathname === '/aweme/v1/web/aweme/detail/' && url.searchParams.get('aweme_id') === id,
    select: json => {
      siteOk(json)
      const [clip] = parseFeed({ aweme_list: [json?.aweme_detail ?? json?.awemeDetail] })
      return clip?.awemeId === id ? clip : null
    },
    afterNavigate: async (target, active) => {
      const facts = await pollPage(target, `(() => {
        if (location.origin !== 'https://www.douyin.com' || location.pathname !== '/video/${id}') return null
        const meta = name => document.querySelector('meta[property="' + name + '"]')?.content
        const video = document.querySelector('video')
        const title = meta('og:title'), url = meta('og:video') || video?.currentSrc
        if (!title || (!video && !meta('og:type')?.startsWith('video') && !url)) return null
        return { title, url: url?.startsWith('https://') ? url : null, cover: meta('og:image'),
          author: document.querySelector('meta[name="author"]')?.content,
          duration: Number.isFinite(video?.duration) ? Math.round(video.duration * 1000) : null }
      })()`, active)
      if (!facts) return null
      return parseFeed({ aweme_list: [{ aweme_id: id, desc: facts.title, author: { nickname: facts.author }, video: {
        play_addr: [facts.url], cover: [facts.cover], duration: facts.duration,
      } }] })[0]
    },
  }, signal)
}

export function getComments(page, id, limit, signal) {
  if (!validAwemeId(id)) throw new MoyuError('invalid-input', '视频 ID 必须是十进制字符串。')
  const select = json => ({ items: parseComments(json, id, limit), sort: 'likes_on_page' })
  return readPageData(page, {
    url: ORIGIN + '/video/' + id,
    matches: url => /^\/aweme\/v1\/web\/comment\/list\/?$/.test(url.pathname) && url.searchParams.get('aweme_id') === id,
    select,
    afterNavigate: async (target, active) => {
      const json = await renderedComments(target, id, active)
      return json && select(json)
    },
  }, signal)
}
