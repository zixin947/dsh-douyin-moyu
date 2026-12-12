import { showBrowserPage } from './browser.js'
import { ORIGIN, pollPage } from './page-data.js'
import { SiteChallenge, visibleChallenge } from './verification.js'
import { MoyuError } from './errors.js'

const SELF_PAGE = ORIGIN + '/user/self'

// Website recovery for recommendations, which use Chrome's own profile.
export async function openWebsiteLogin(browser, signal) {
  const page = await browser.primaryPage(signal)
  await showBrowserPage(browser, page, signal)
  // Reopening the action during QR authentication must not reset the challenge.
  const onSite = await page.evaluate("location.protocol === 'https:' && (location.hostname === 'douyin.com' || location.hostname.endsWith('.douyin.com'))", signal)
  if (!onSite) await page.navigate(SELF_PAGE, signal)
  await pollPage(page, `(() => {
    if (location.origin !== 'https://www.douyin.com') return false
    const visible = selector => Array.from(document.querySelectorAll(selector)).find(el =>
      el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
    if (visible('[data-e2e="login-modal"], [role="dialog"]')) return true
    const login = visible('[data-e2e="top-login-button"]')
    if (!login) return false
    login.click()
    return true
  })()`, signal, 1800)
  return page
}

function signedIn(inspect) {
  if (location.origin !== 'https://www.douyin.com' || document.readyState !== 'complete' || inspect(true)) return false
  const visible = el => el.getClientRects().length > 0 && !el.closest('[hidden],[inert],[aria-hidden="true"]') &&
    (!el.checkVisibility || el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
  const any = selector => [...document.querySelectorAll(selector)].some(visible)
  return !any('[data-e2e="top-login-button"],[data-e2e="login-button"]') &&
    any('[data-e2e="top-user-avatar"],[data-e2e="user-avatar"],[data-e2e="user-info"]')
}

export function isWebsiteSignedIn(page, signal) {
  return page.evaluate('(' + signedIn + ')(' + visibleChallenge + ')', signal)
}

// Resolve the actual website account immediately before approval and again
// on the action page. Do not compare website IDs with Open Platform OpenIDs.
export async function websiteProfile(page, signal, navigate = true) {
  if (navigate) await page.navigate(SELF_PAGE, signal)
  const ready = await pollPage(page, "location.origin === 'https://www.douyin.com' && document.readyState !== 'loading'", signal)
  if (!ready) throw new MoyuError('account-unknown', '无法确认当前网页账号。')
  const state = await page.evaluate(`(async () => {
    if (location.origin !== 'https://www.douyin.com') return null
    const gate = (${visibleChallenge})(true)
    if (gate) return { gate }
    try {
      const response = await fetch('/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383', {
        credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(4000)
      })
      if (!response.ok) return null
      const result = await response.json()
      const user = result.user ?? result.data?.user
      const id = user?.sec_uid || user?.uid
      if (result.status_code !== 0 || typeof id !== 'string' || !id || id === '0' || !user?.nickname) return null
      return { id, nickname: String(user.nickname).slice(0,100) }
    } catch { return null }
  })()`, signal)
  if (state?.gate && state.gate.kind !== 'not-logged-in') throw new SiteChallenge(state.gate.kind, SELF_PAGE, state.gate.reason)
  if (!state?.id) throw new MoyuError('account-unknown', '请先在抖音网页确认登录账号。')
  return state
}
