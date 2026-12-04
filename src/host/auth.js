import { showBrowserPage } from './browser.js'
import { ORIGIN, pollPage } from './page-data.js'
import { visibleChallenge } from './verification.js'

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
