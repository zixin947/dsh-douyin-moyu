import { ORIGIN, pollPage, readPageData } from './page-data.js'
import { pageChallenge, SiteChallenge } from './verification.js'
import { validAwemeId } from './douyin.js'
import { MoyuError } from './errors.js'
import { websiteProfile } from './auth.js'

const unavailable = () => new MoyuError('control-unavailable', '官网没有可确认的互动控件。')
const actions = { like: '点赞', favorite: '收藏', comment: '发布评论' }

export function validateInteraction({ awemeId, action, text }) {
  if (!validAwemeId(awemeId) || !Object.hasOwn(actions, action)) throw new MoyuError('invalid-input', '需要视频 ID 和支持的互动操作。')
  if (action === 'comment' ? typeof text !== 'string' || !text.trim() || text.length > 300 : text !== undefined) {
    throw new MoyuError('invalid-input', '评论需要 1 到 300 字，其他操作只接受视频 ID。')
  }
}

// This check is inside the executor. Neither the model nor an RPC payload can
// grant permission, and denial does not start a browser or change account state.
export function requireInteraction(config) {
  if (config.allowInteractions !== true) throw new MoyuError('interaction-disabled', '账号互动未获授权。插件配置 allowInteractions 默认为 false。')
}

export async function authorizedInteraction(args, exec, config, approval, perform, identify) {
  requireInteraction(config)
  exec.signal.throwIfAborted()
  validateInteraction(args)
  if (!approval || !exec.agent) throw new MoyuError('approval-unavailable', '当前会话无法确认这次互动。')
  const account = await identify?.(exec.signal)
  const label = account ? '网页账号 ' + account.nickname + ' · ' + account.id.slice(-6) + '\n' : ''
  const reason = label + actions[args.action] + ' · ' + ORIGIN + '/video/' + args.awemeId +
    (args.action === 'comment' ? '\n' + args.text.trim() : '')
  const outcome = await approval.request({ agent: exec.agent, callId: exec.callId, signal: exec.signal,
    toolName: 'douyin_interact', reason })
  exec.signal.throwIfAborted()
  if (outcome !== 'allowed-once') throw new MoyuError('interaction-denied', '这次互动未获批准。')
  requireInteraction(config)
  return perform(args, exec.signal, account)
}

function toggleOnPage(id, action, commit) {
  if (location.origin !== 'https://www.douyin.com' || location.pathname !== '/video/' + id) return null
  const scope = document.querySelector('[data-e2e="feed-active-video"]') || document
  const activeId = scope.getAttribute?.('data-aweme-id') || scope.getAttribute?.('data-e2e-vid')
  if (activeId && activeId !== id) return null
  const selector = action === 'like' ? '[data-e2e="video-player-digg"],[data-e2e="feed-digg-icon"]' :
    '[data-e2e="video-player-collect"],[data-e2e="feed-collect-icon"]'
  const visible = [...scope.querySelectorAll(selector)].filter(el => el.getClientRects().length)
  if (visible.length !== 1) return null
  const el = visible[0].closest('button,[role="button"]') || visible[0]
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return null
  const label = el.getAttribute('aria-label') || el.title
  const verb = action === 'like' ? '点赞' : '收藏'
  const pressed = el.getAttribute('aria-pressed')
  if (pressed === 'true' || label === '取消' + verb || label === '已' + verb) return 'on'
  if (pressed !== 'false' && label !== verb) return null
  if (commit) el.click()
  return 'off'
}

async function publishComment(page, id, text, signal, checkAllowed, checkAccount) {
  let submitted = false
  const correctPage = "location.origin === 'https://www.douyin.com' && location.pathname === '/video/" + id + "'"
  try {
    return await readPageData(page, {
      url: ORIGIN + '/video/' + id,
      matches: url => url.pathname === '/aweme/v1/web/comment/publish/',
      select: data => {
        if (!submitted) return null
        if (data?.status_code !== 0) throw new MoyuError('site-rejected', '抖音拒绝发布评论。')
        const c = data.comment
        return c?.text === text && String(c.aweme_id) === id && typeof c.cid === 'string'
          ? { status: 'applied', commentId: c.cid } : null
      },
      afterNavigate: async (target, active) => {
        const selector = '[data-e2e="comment-input"] textarea,[data-e2e="comment-input"] [contenteditable="true"],textarea[data-e2e="comment-input"],[data-e2e="comment-input"][contenteditable="true"]'
        const focus = `(() => {
          if (!(${correctPage})) return false
          const input = document.querySelector(${JSON.stringify(selector)})
          if (!input?.getClientRects().length || (input.value || input.textContent || '').trim()) return false
          input.focus(); return document.activeElement === input
        })()`
        if (!await target.evaluate(focus, active)) {
          const open = 'document.querySelector(\'[data-e2e="feed-comment-icon"],[data-e2e="video-comment-icon"]\')'
          if (await pollPage(target, '(' + correctPage + ') && !!' + open + '?.getClientRects().length', active, 1500)) {
            await target.evaluate('(' + correctPage + ') && ' + open + '?.click()', active)
          }
          if (!await pollPage(target, focus, active)) throw unavailable()
        }
        checkAllowed()
        await target.send('Input.insertText', { text }, active)
        await checkAccount()
        checkAllowed()
        submitted = true
        const clicked = await target.evaluate(`(() => {
          if (!(${correctPage})) return false
          const input = document.querySelector(${JSON.stringify(selector)})
          const send = document.querySelector('[data-e2e="comment-publish"],[data-e2e="comment-submit"]')
          if ((input?.value || input?.textContent || '').trim() !== ${JSON.stringify(text)} ||
              !send?.getClientRects().length || send.disabled || send.getAttribute('aria-disabled') === 'true') return false
          send.click(); return true
        })()`, active)
        if (!clicked) { submitted = false; throw unavailable() }
      },
    }, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (submitted && !['site-denied', 'site-rejected', 'site-rate-limited', 'verification-required'].includes(error.code)) return { status: 'unconfirmed' }
    throw error
  }
}

export async function performInteraction(page, args, signal, checkAllowed = () => {}, approvedAccount) {
  validateInteraction(args)
  const { awemeId: id, action } = args
  checkAllowed()
  async function checkAccount() {
    if (approvedAccount && (await websiteProfile(page, signal, false)).id !== approvedAccount.id) {
      throw new MoyuError('account-changed', '网页账号已经切换，请重新确认本次操作。')
    }
  }
  if (action === 'comment') return publishComment(page, id, args.text.trim(), signal, checkAllowed, checkAccount)
  await page.navigate(ORIGIN + '/video/' + id, signal)
  const probe = commit => '(' + toggleOnPage.toString() + ')(' + [JSON.stringify(id), JSON.stringify(action), commit].join(',') + ')'
  const before = await pollPage(page, probe(false), signal)
  const gate = await pageChallenge(page, signal)
  if (gate) throw new SiteChallenge(gate.kind, ORIGIN + '/video/' + id, gate.reason)
  if (!before) throw unavailable()
  if (before === 'on') return { status: 'already-applied' }
  await checkAccount()
  checkAllowed()
  let clicked
  try { clicked = await page.evaluate(probe(true), signal) } catch { signal.throwIfAborted(); return { status: 'unconfirmed' } }
  if (clicked === 'on') return { status: 'already-applied' }
  if (clicked !== 'off') throw unavailable()
  const confirmed = await pollPage(page, '(' + probe(false) + ') === "on"', signal).catch(() => { signal.throwIfAborted(); return false })
  return { status: confirmed ? 'applied' : 'unconfirmed' }
}
