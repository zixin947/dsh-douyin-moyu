import { setTimeout as delay } from 'node:timers/promises'
import { MoyuError } from './errors.js'
import { MAX_JSON_BYTES, RESOURCE_BUFFER_BYTES } from './read-limits.js'
import { ORIGIN, pageChallenge, responseChallenge, responseNeedsLogin, SiteChallenge } from './verification.js'

export { ORIGIN }

export async function pollPage(page, expression, signal, timeoutMs = 3500) {
  const until = Date.now() + timeoutMs
  do {
    signal.throwIfAborted()
    try {
      const result = await page.evaluate(expression, signal)
      if (result) return result
    } catch (error) {
      // A main-frame document can be replaced between navigation and evaluation.
      if (!['cdp-error', 'page-error'].includes(error.code)) throw error
    }
    await delay(150, undefined, { signal })
  } while (Date.now() < until)
  return null
}

// Timeout diagnostics carry routes, never query strings, fragments, credentials,
// response bodies or raw hydration data. Keep user/video identifiers out of paths.
function routePath(path) {
  return path.split('/').slice(0, 10).map(part => !part || /^(?:v\d{1,2}|[a-z][a-z_-]{0,31})$/i.test(part) ? part : '…').join('/')
}

function pageAddress(raw) {
  if (raw === 'about:blank') return raw
  const u = typeof raw === 'string' ? URL.parse(raw) : null
  if (!u || !['https:', 'http:'].includes(u.protocol)) return null
  if (u.hostname !== 'douyin.com' && !u.hostname.endsWith('.douyin.com')) return u.origin
  const privateRoute = /^\/(user|video|search|share)\/.+/.exec(u.pathname)
  return u.origin + (privateRoute ? '/' + privateRoute[1] + '/…' : routePath(u.pathname))
}

const needsLogin = () => new MoyuError('not-logged-in', '抖音推荐页要求登录，请在官网完成登录后再试。')

// Subscribe before navigation. Only an expected official endpoint may supply a
// response body. The recommendation reader may also inspect the rendered page.
export async function readPageData(page, { url, matches, select, afterNavigate, inspectDocument, displayedFeed = false, timeoutMs = 12_000 }, signal) {
  const lifetime = new AbortController()
  const active = AbortSignal.any([page.signal, lifetime.signal, ...(signal ? [signal] : [])])
  active.throwIfAborted()
  const result = Promise.withResolvers()
  const requests = new Map()
  const pendingRequests = new Set()
  let observedBlock
  const trace = inspectDocument ? { requestedUrl: pageAddress(url), pageUrl: null, pageTitle: '', visibility: null, apiPaths: [], trigger: null } : null
  function sizeError(bytes, transfer = false) {
    const limit = transfer ? RESOURCE_BUFFER_BYTES : MAX_JSON_BYTES
    const label = transfer ? '接口传输数据' : '接口响应正文'
    return new MoyuError('page-format', label + '已达 ' + bytes + ' 字节，超过 ' + limit / (1024 * 1024) + ' MiB 上限。', {
      details: { ...trace, reason: 'response-too-large', sizeKind: transfer ? 'transfer' : 'decoded', observedBytes: bytes, limitBytes: limit },
    })
  }
  const official = source => source?.origin === ORIGIN || (!!trace && source?.origin === 'https://douyin.com')
  // The desktop site can serve its first-party JSON on www-hj while the
  // document stays on www. Continue to check the exact route and resource type.
  const apiOrigin = source => official(source) || source?.origin === 'https://www-hj.douyin.com'
  function observe(source) {
    if (!trace || source?.protocol !== 'https:' || !(source.hostname === 'douyin.com' || source.hostname.endsWith('.douyin.com')) || !/^\/aweme\/v\d+\/web\//.test(source.pathname)) return
    const path = (official(source) ? '' : source.origin) + routePath(source.pathname)
    if (!trace.apiPaths.includes(path)) {
      if (trace.apiPaths.length === 12) trace.apiPaths.shift()
      trace.apiPaths.push(path)
    }
  }
  let denial, mainFrame, mainLoader, documentDenied = false, bodies = 0, readyAt
  // A retained tab can still emit replies from its previous document.
  let awaitingDocument = true
  const currentLoader = loader => !loader || (!awaitingDocument && (!mainLoader || mainLoader === loader))
  const limitReached = () => {
    denial = new MoyuError('site-rate-limited', '抖音暂时限制了请求频率。')
    result.reject(denial)
  }
  const timedOut = () => {
    if (denial) return denial
    if (trace?.responseIssue === 'page-format') return new MoyuError('page-format', '推荐接口已响应，但未读到可识别的视频。', { details: trace })
    return new MoyuError('data-unavailable', trace ? '抖音推荐页未返回可识别的视频。' :
      '页面未在限定时间内提供所需数据。', { details: trace ?? {} })
  }
  const off = []
  const abort = () => result.reject(active.reason)
  active.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(() => lifetime.abort(timedOut()), timeoutMs)
  const intended = new URL(url).href

  off.push(page.on('Network.requestWillBeSent', ({ requestId, type, frameId, loaderId, request }) => {
    const source = URL.parse(request.url)
    if (type === 'Document' && (source?.href === intended || (mainFrame && mainFrame === frameId))) {
      if (loaderId && mainLoader !== loaderId) { requests.clear(); pendingRequests.clear() }
      mainFrame = frameId
      mainLoader = loaderId
      awaitingDocument = false
    }
    if (!currentLoader(loaderId)) return
    if (requestId && (type === 'XHR' || type === 'Fetch' || (trace && type === 'Other')) && apiOrigin(source) && matches(source)) pendingRequests.add(requestId)
    else pendingRequests.delete(requestId)
    observe(source)
  }))
  off.push(page.on('Network.responseReceived', ({ requestId, frameId, loaderId, type, response }) => {
    const source = URL.parse(response.url)
    if (!(type === 'Document' ? official(source) : apiOrigin(source)) || !currentLoader(loaderId)) return
    observe(source)
    if (type === 'Document') {
      if (source.href !== intended && (!mainFrame || frameId !== mainFrame)) return
      if (trace) trace.pageUrl = pageAddress(source.href)
      if (response.status === 429) return limitReached()
      if (response.status === 401 || response.status === 403) {
        denial = trace && response.status === 401 ? needsLogin() : new MoyuError('site-denied', '抖音拒绝了此次请求。')
        documentDenied = true
      }
      return
    }
    const jsonType = /json/i.test(response.mimeType || '')
    if ((type !== 'XHR' && type !== 'Fetch' && !(trace && type === 'Other' && jsonType)) || !matches(source)) return
    if (response.status === 429) return limitReached()
    if (response.status === 401 || response.status === 403) {
      denial = trace && response.status === 401 ? needsLogin() : new MoyuError('site-denied', '抖音拒绝了此次请求。')
      if (!jsonType) return result.reject(denial)
      requests.set(requestId, { refused: denial, path: routePath(source.pathname), loaderId, decodedBytes: 0 })
    } else if (response.status >= 200 && response.status < 300) {
      requests.set(requestId, { path: routePath(source.pathname), loaderId, decodedBytes: 0 })
    }
  }))
  off.push(page.on('Network.dataReceived', ({ requestId, dataLength }) => {
    const entry = requests.get(requestId)
    if (!entry || !Number.isSafeInteger(dataLength) || dataLength <= 0) return
    entry.decodedBytes += dataLength
    if (entry.decodedBytes > MAX_JSON_BYTES) {
      requests.delete(requestId)
      result.reject(entry.refused ?? sizeError(entry.decodedBytes))
    }
  }))
  off.push(page.on('Network.loadingFailed', ({ requestId }) => {
    pendingRequests.delete(requestId)
    const refused = requests.get(requestId)?.refused
    requests.delete(requestId)
    if (refused) result.reject(refused)
  }))
  off.push(page.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    pendingRequests.delete(requestId)
    if (!requests.has(requestId)) return
    const { refused, path, loaderId } = requests.get(requestId)
    requests.delete(requestId)
    // Transfer length can include HTTP overhead or compressed content. It is
    // only a coarse guard; enforce the JSON budget on decoded bytes below.
    if (encodedDataLength > RESOURCE_BUFFER_BYTES) {
      result.reject(refused ?? sizeError(encodedDataLength, true))
      return
    }
    bodies++
    void page.send('Network.getResponseBody', { requestId }, active).then(({ body, base64Encoded }) => {
      if (!currentLoader(loaderId)) return
      if (typeof body !== 'string') throw new MoyuError('page-format', '抖音返回的页面数据格式无法识别。')
      const size = Buffer.byteLength(body, base64Encoded ? 'base64' : 'utf8')
      if (size > MAX_JSON_BYTES) {
        result.reject(refused ?? sizeError(size))
        return
      }
      let json
      try { json = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body) } catch {
        throw new MoyuError('page-format', '抖音返回的页面数据格式无法识别。')
      }
      const kind = responseChallenge(json)
      if (kind) throw new SiteChallenge(kind, url, { source: 'response', match: path })
      if (trace && responseNeedsLogin(json)) throw needsLogin()
      if (refused) throw refused
      const selected = select(json)
      if (selected != null) result.resolve(selected)
    }).catch(error => {
      if (!currentLoader(loaderId)) return
      if (trace && !refused && !denial && ['cdp-error', 'page-format'].includes(error.code)) {
        trace.responseIssue = error.code
      } else {
        if (error instanceof SiteChallenge || error.code === 'not-logged-in') observedBlock = error
        result.reject(observedBlock ?? refused ?? error)
      }
    }).finally(() => { bodies-- })
  }))

  const pendingResponse = () => pendingRequests.size > 0 || requests.size > 0 || bodies > 0
  let intermediateUntil
  const check = async (collect, displayed = false) => {
    try {
      let gate, reason
      if (inspectDocument) {
        const elapsed = Date.now() - readyAt
        const info = await inspectDocument(page, active, { collect: collect && !denial && !observedBlock && !pendingResponse(), elapsed, displayed })
        trace.pageUrl = pageAddress(info.pageUrl) ?? trace.pageUrl
        if (typeof info.pageTitle === 'string') trace.pageTitle = info.pageTitle.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 100)
        if (['visible', 'hidden'].includes(info.visibility)) trace.visibility = info.visibility
        if (['recommend-tab', 'scroll'].includes(info.trigger)) trace.trigger = info.trigger
        gate = info.gate
        reason = info.reason
        if (displayed) {
          if (info.httpStatus === 429) throw new MoyuError('site-rate-limited', '抖音暂时限制了请求频率。')
          if (info.httpStatus === 403) denial = new MoyuError('site-denied', '抖音拒绝了此次请求。')
          if (info.httpStatus === 401) denial = needsLogin()
        }
        if (!gate && !denial && !observedBlock && !pendingResponse() && collect && info.value) return info.value
        if (!gate && denial && (displayed || documentDenied && elapsed >= 1000)) throw denial
      } else {
        const evidence = await pageChallenge(page, active)
        gate = evidence?.kind
        reason = evidence?.reason
      }
      if (gate === 'not-logged-in') throw needsLogin()
      // The site can replace its intermediate document itself. An interactive
      // widget or a server challenge remains authoritative immediately.
      if (gate === 'captcha' && reason?.source === 'title' && reason.match === '验证码中间页' && !observedBlock) {
        intermediateUntil ??= Date.now() + Math.min(1500, timeoutMs / 4)
        const remaining = intermediateUntil - Date.now()
        if (remaining > 0) {
          await delay(remaining, undefined, { signal: active })
          return check(collect, displayed)
        }
      }
      if (gate === 'captcha' || gate === 'login-verification') throw new SiteChallenge(gate, url, reason)
    } catch (error) {
      if (!['cdp-error', 'page-error'].includes(error.code)) throw error
    }
    return null
  }
  const navigation = (async () => {
    if (displayedFeed && inspectDocument) {
      const { frameTree } = await page.send('Page.getFrameTree', {}, active)
      mainFrame = frameTree?.frame.id
      mainLoader = frameTree?.frame.loaderId
      awaitingDocument = false
    }
    await page.send('Network.enable', { maxTotalBufferSize: 2 * RESOURCE_BUFFER_BYTES, maxResourceBufferSize: RESOURCE_BUFFER_BYTES }, active)
    readyAt = Date.now()
    if (displayedFeed && inspectDocument) {
      // The user may already be watching the released video. Read rendered
      // cards first, without reloading their tab or touching a verification UI.
      const current = await check(true, true)
      if (current) { result.resolve(current); return true }
    }
    if (observedBlock || denial) throw observedBlock ?? denial
    awaitingDocument = true
    await page.navigate(url, active, inspectDocument ? timeoutMs : undefined)
    awaitingDocument = false
    readyAt = Date.now()
    return false
  })()
  const drive = (async () => {
    if (await navigation) return
    const first = await check(true)
    if (first) { result.resolve(first); return }
    await Promise.all([
      (async () => {
        const fallback = await afterNavigate?.(page, active)
        if (fallback != null) {
          while (pendingResponse()) await delay(45, undefined, { signal: active })
          await check(false)
          if (observedBlock) throw observedBlock
          if (denial) throw denial
          result.resolve(fallback)
        }
      })().catch(result.reject),
      (async () => {
        while (!active.aborted) {
          await delay(350, undefined, { signal: active })
          const value = await check(true)
          if (value) { result.resolve(value); return }
        }
      })().catch(result.reject),
    ])
  })().catch(result.reject)
  try {
    const value = await result.promise
    await navigation
    await check(false)
    active.throwIfAborted()
    if (observedBlock) throw observedBlock
    if (denial) throw denial
    return value
  } catch (error) {
    active.throwIfAborted()
    if (trace && error?.code === 'timeout') throw timedOut()
    if (trace && error?.code === 'navigation-failed') {
      if (error.details?.networkCode) trace.networkCode = error.details.networkCode
      throw new MoyuError(error.code, error.message, { details: trace })
    }
    throw error
  } finally {
    clearTimeout(timer)
    active.removeEventListener('abort', abort)
    lifetime.abort()
    for (const unsubscribe of off) unsubscribe()
    await drive
  }
}
