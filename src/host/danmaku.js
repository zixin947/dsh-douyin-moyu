import { MoyuError } from './errors.js'
import { pollPage, readPageData } from './page-data.js'
import { ORIGIN, responseChallenge, responseNeedsLogin, SiteChallenge, visibleChallenge } from './verification.js'
import { MAX_JSON_BYTES } from './read-limits.js'
import { renderedComments } from './comment-page.js'
import { parseComments, validAwemeId } from './douyin.js'

// Also runs in the official document. Only text, identifiers and display times leave the page.
export function parseDanmaku(json, id, limit) {
  if (Number(json?.status_code) !== 0 || !Array.isArray(json.danmaku_list)) return null
  const seen = new Set(), items = []
  for (const row of json.danmaku_list) {
    if (!row || row.is_ad || (row.item_id != null && String(row.item_id) !== id)) continue
    const text = typeof row.text === 'string' && row.text.trim().slice(0, 180)
    const offset = Number(row.offset_time)
    const offsetMs = Number.isSafeInteger(offset) && offset >= 0 ? offset : 0
    const key = String(row.danmaku_id_str ?? row.danmaku_id ?? (offsetMs + '-' + text))
    if (!text || seen.has(key)) continue
    seen.add(key)
    items.push({ id: key.slice(0, 220), text, offsetMs })
    if (items.length >= limit) break
  }
  return items.sort((a, b) => a.offsetMs - b.offsetMs)
}

async function nativeInPage(id, limit, maxBytes, project, inspect, challenge, needsLogin) {
  const detail = location.pathname === '/video/' + id
  const modal = /^\/(?:jingxuan\/?)?$/.test(location.pathname) && new URLSearchParams(location.search).get('modal_id') === id
  if (location.origin !== 'https://www.douyin.com' || !(detail || modal)) return null
  const gate = inspect(true)
  if (gate) return { gate }
  const endpoint = new URL('/aweme/v1/web/danmaku/get_v2/', location.origin)
  const duration = Math.round(document.querySelector('video')?.duration * 1000)
  const ms = Number.isSafeInteger(duration) && duration > 0 ? duration : 60_000
  endpoint.search = new URLSearchParams({ device_platform: 'webapp', aid: '6383', item_id: id,
    start_time: '0', end_time: String(Math.min(ms, 60_000)), duration: String(ms) })
  try {
    const res = await fetch(endpoint, { credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(2500) })
    if (!res.ok || +res.headers.get('content-length') > maxBytes) { await res.body?.cancel(); return { http: res.status } }
    const reader = res.body.getReader(), decoder = new TextDecoder(), chunks = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) { await reader.cancel(); return {} }
      chunks.push(decoder.decode(value, { stream: true }))
    }
    chunks.push(decoder.decode())
    const json = JSON.parse(chunks.join(''), (key, value, context) =>
      (key === 'item_id' || key === 'danmaku_id') && typeof value === 'number' && !Number.isSafeInteger(value) ? context.source : value)
    return { items: project(json, id, limit), challenge: challenge(json), login: needsLogin(json) }
  } catch { return {} }
}

export function getDanmaku(page, id, limit, signal) {
  if (!validAwemeId(id)) throw new MoyuError('invalid-input', '视频 ID 无效。')
  const url = ORIGIN + '/video/' + id
  const comments = Promise.withResolvers()
  const fallback = items => ({ source: items.length ? 'comments' : 'empty',
    items: items.map(row => ({ id: row.id, text: row.text.slice(0, 180) })) })
  return readPageData(page, {
    url, timeoutMs: 14_000,
    matches: u => /^\/aweme\/v1\/web\/comment\/list\/?$/.test(u.pathname) && u.searchParams.get('aweme_id') === id,
    select: json => {
      if (responseNeedsLogin(json)) throw new MoyuError('not-logged-in', '抖音要求登录后才能读取评论。')
      const rows = json?.comments ?? json?.data?.comments
      if ((json?.status_code == null || Number(json.status_code) === 0) &&
          (Array.isArray(rows) || (json?.comments === null && json.has_more === 0))) {
        comments.resolve(fallback(parseComments(json, id, limit)))
      }
      return null
    },
    afterNavigate: async (target, active) => {
      const args = [JSON.stringify(id), limit, MAX_JSON_BYTES, parseDanmaku, visibleChallenge, responseChallenge, responseNeedsLogin]
      const native = await pollPage(target, '(' + nativeInPage + ')(' + args.join(',') + ')', active, 2600)
      const gate = native?.gate?.kind ?? native?.challenge
      if (gate === 'not-logged-in' || native?.login || native?.http === 401) throw new MoyuError('not-logged-in', '抖音要求登录后才能读取弹幕。')
      if (gate) throw new SiteChallenge(gate, url, native.gate?.reason ?? { source: 'response', match: '/aweme/v1/web/danmaku/get_v2/' })
      if (native?.http === 403) throw new MoyuError('site-denied', '抖音拒绝了此次弹幕请求。')
      if (native?.http === 429) throw new MoyuError('site-rate-limited', '抖音暂时限制了请求频率。')
      if (native?.items?.length) return { source: 'native', items: native.items }
      return Promise.race([comments.promise, (async () => {
        const json = await renderedComments(target, id, active)
        if (json) return fallback(parseComments(json, id, limit))
        if (native?.items) return fallback([])
        throw new MoyuError('data-unavailable', '网页暂时未提供弹幕或评论。')
      })()])
    },
  }, signal)
}
