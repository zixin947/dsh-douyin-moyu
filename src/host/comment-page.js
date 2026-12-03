import { createHash } from 'node:crypto'
import { MoyuError } from './errors.js'
import { pollPage } from './page-data.js'
import { ORIGIN, SiteChallenge, visibleChallenge } from './verification.js'

// Runs inside the requested video page. A server-rendered discussion can be
// complete without the browser ever issuing a comment/list request.
function commentDocument(id, open, inspectAccess) {
  if (location.origin !== 'https://www.douyin.com') return null
  const gate = inspectAccess(true)
  if (gate) return { gate }
  const detail = location.pathname === '/video/' + id
  const modal = /^\/(?:jingxuan\/?)?$/.test(location.pathname) && new URLSearchParams(location.search).get('modal_id') === id
  if (!detail && !modal) return null
  const visible = el => el?.getClientRects().length && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    (el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : getComputedStyle(el).visibility === 'visible')
  const pane = Array.from(document.querySelectorAll('[data-e2e="comment-list"]')).find(visible)
  if (!pane) {
    if (open) {
      const button = Array.from(document.querySelectorAll('[data-e2e="feed-comment-icon"],[data-e2e="video-comment-icon"],[data-e2e="comment-icon"]')).find(visible)
      if (button) { button.click(); return true }
    }
    return null
  }
  if (open) return true
  const readText = node => {
    if (!node) return ''
    const copy = node.cloneNode(true)
    for (const img of copy.querySelectorAll('img[alt]')) img.replaceWith(img.alt)
    return (copy.textContent || '').trim().slice(0, 2000)
  }
  const items = []
  for (const row of Array.from(pane.querySelectorAll('[data-e2e="comment-item"]')).slice(0, 100)) {
    if (!visible(row) || row.parentElement?.closest('[data-e2e="comment-item"]')) continue
    const info = row.querySelector('.comment-item-info-wrap')
    const author = (info || row).querySelector('a[href*="/user/"]')
    const content = row.querySelector('[data-e2e="comment-content"],[data-e2e="comment-text"],.comment-item-content') || info?.nextElementSibling
    if (!visible(content)) continue
    const text = readText(content)
    if (!text || !author) continue
    const likes = row.querySelector('[data-e2e="comment-like-count"],.comment-item-stats-container p span')
    const match = /^([\d]+(?:\.\d+)?)([万亿wWkK]?)\+?$/.exec(likes?.textContent?.trim().replace(/[,，]/g, '') ?? '')
    const scale = { 万: 1e4, w: 1e4, W: 1e4, 亿: 1e8, k: 1e3, K: 1e3 }
    const url = URL.parse(author.href)
    items.push({ cid: row.getAttribute('data-comment-id') || row.getAttribute('data-cid'), text,
      user: { nickname: readText(author).slice(0, 128), sec_uid: url?.origin === location.origin ? url.pathname.match(/^\/user\/([^/]{1,192})\/?$/)?.[1] : undefined },
      digg_count: match ? Math.round(Number(match[1]) * (scale[match[2]] || 1)) : null })
  }
  if (items.length) return items
  return /^(?:暂无评论|还没有评论)[。！!…]?$/.test(pane.innerText.trim()) ? [] : null
}

export async function renderedComments(page, id, signal) {
  async function inspect(open, timeout) {
    const query = '(' + commentDocument + ')(' + JSON.stringify(id) + ',' + open + ',' + visibleChallenge + ')'
    const value = await pollPage(page, query, signal, timeout)
    if (value?.gate?.kind === 'not-logged-in') throw new MoyuError('not-logged-in', '抖音要求登录后才能读取评论。')
    if (value?.gate) throw new SiteChallenge(value.gate.kind, ORIGIN + '/video/' + id, value.gate.reason)
    return value
  }
  await inspect(true, 3500)
  const rows = await inspect(false, 6500)
  if (!Array.isArray(rows)) return null
  for (const row of rows) {
    if (!row.cid) row.cid = 'visible-' + createHash('sha256').update(JSON.stringify([id, row.user, row.text])).digest('hex').slice(0, 24)
  }
  return { comments: rows }
}
