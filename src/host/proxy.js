import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { Agent, request } from 'node:https'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { MoyuError } from './errors.js'

const LOOPBACK = '127.0.0.1'
const TTL = 15 * 60 * 1000
const REDIRECTS = [301, 302, 303, 307, 308]
const MEDIA_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']

export function isMediaUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 8192) return false
  const url = URL.parse(raw)
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false
  return url.hostname === 'douyinvod.com' || url.hostname.endsWith('.douyinvod.com') ||
    (url.hostname === 'www.douyin.com' && /^\/aweme\/v1\/play(?:wm)?\/$/.test(url.pathname))
}

function validRange(range) {
  if (typeof range !== 'string' || range.length >= 80) return false
  const match = /^bytes=(\d*)-(\d*)$/.exec(range)
  if (!match) return false
  const [, first, last] = match
  if (!first) return !!last && BigInt(last) > 0n
  return !last || BigInt(first) <= BigInt(last)
}

function end(res, status, headers = {}) {
  res.writeHead(status, { 'cache-control': 'no-store', ...headers })
  res.end()
}

async function directMediaRequest(agent, url, { method, headers, signal }, direct) {
  const options = await direct?.options(new URL(url).hostname, signal)
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const req = request(url, { ...options, agent, method, headers, signal }, response => {
      const strategy = new ByteLengthQueuingStrategy({ highWaterMark: response.readableHighWaterMark })
      resolve({
        status: response.statusCode,
        headers: new Headers(response.headers),
        body: Readable.toWeb(response, { strategy }),
      })
    })
    req.once('error', reject)
    req.end()
  })
}

// Registration is private to the feed reader. The public endpoint takes a
// short-lived ticket; neither the HTTP client nor the RPC caller supplies a URL.
export class MediaProxy {
  #videos = new Map()
  #tickets = new Map()
  #server
  #listening
  #lifetime = new AbortController()
  // A DSH process can enable an environment proxy or replace its global fetch dispatcher.
  #agent = new Agent({ keepAlive: true, proxyEnv: {} })

  constructor({ fetchMedia, now = Date.now, direct } = {}) {
    this.fetchMedia = fetchMedia ?? ((url, options) => directMediaRequest(this.#agent, url, options, direct))
    this.now = now
  }

  #remove(entry) {
    if (this.#videos.get(entry.id) === entry) this.#videos.delete(entry.id)
    this.#tickets.delete(entry.ticket)
  }

  remember(videos) {
    this.#lifetime.signal.throwIfAborted()
    for (const video of videos) {
      if (!isMediaUrl(video.videoUrl)) {
        this.#videos.delete(video.id)
        continue
      }
      const previous = this.#videos.get(video.id)
      // A player already seeking in the old representation can finish on its
      // original ticket when a refreshed feed supplies a different rendition.
      const reuse = previous?.url === video.videoUrl && previous.expires > this.now()
      if (reuse) this.#tickets.delete(previous.ticket)
      const entry = reuse ? previous : { id: video.id, url: video.videoUrl, ticket: randomBytes(24).toString('base64url') }
      entry.alternates = (video.alternates || []).filter(isMediaUrl).slice(0, 3)
      entry.expires = this.now() + TTL
      this.#videos.set(entry.id, entry)
      this.#tickets.set(entry.ticket, entry)
      if (this.#tickets.size > 128) this.#remove(this.#tickets.values().next().value)
    }
  }

  async address(id) {
    this.#lifetime.signal.throwIfAborted()
    const entry = this.#videos.get(id)
    if (!entry || entry.expires <= this.now()) {
      if (entry) this.#remove(entry)
      throw new MoyuError('media-unavailable', '播放地址已失效或暂不支持，请刷新推荐或打开原视频。')
    }
    if (!this.#listening) {
      const server = createServer((req, res) => {
        void this.#serve(req, res).catch(() => {
          if (res.destroyed) return
          if (res.headersSent) res.destroy()
          else end(res, 502)
        })
      })
      this.#server = server
      this.#listening = new Promise((resolve, reject) => {
        const fail = () => {
          this.#listening = undefined
          reject(new MoyuError('proxy-unavailable', '本地播放服务未能启动。'))
        }
        server.once('error', fail)
        server.listen(0, LOOPBACK, () => {
          server.off('error', fail)
          resolve(server.address().port)
        })
      })
    }
    const port = await this.#listening
    this.#lifetime.signal.throwIfAborted()
    return { url: 'http://' + LOOPBACK + ':' + port + '/media/' + entry.ticket, expiresAt: entry.expires }
  }

  playbackStatus(id, ticket) {
    const entry = this.#tickets.get(ticket)
    if (!entry || entry.id !== id || entry.expires <= this.now()) return { httpStatus: null, relayStatus: null }
    return { httpStatus: entry.httpStatus ?? null, relayStatus: entry.relayStatus ?? null,
      ...(entry.reason ? { reason: entry.reason } : {}) }
  }

  async #upstream(url, method, headers, signal) {
    for (let hop = 0; hop <= 3; hop++) {
      if (!isMediaUrl(url)) throw new MoyuError('media-redirect', '媒体跳转地址不可用。')
      const response = await this.fetchMedia(url, { method, redirect: 'manual', credentials: 'omit', headers, signal })
      if (!REDIRECTS.includes(response.status)) return response
      const location = response.headers.get('location')
      await response.body?.cancel()
      url = location && URL.parse(location, url)?.href
    }
    throw new MoyuError('media-redirect', '媒体跳转次数过多。')
  }

  async #request(entry, method, headers, signal) {
    const primary = entry.preferred || entry.url
    const mirror = [entry.url, ...entry.alternates].find(url => url !== primary) || primary
    for (const [attempt, url] of [primary, mirror].entries()) {
      signal.throwIfAborted()
      const deadline = new AbortController()
      const timer = setTimeout(() => deadline.abort(), 12_000)
      try {
        const response = await this.#upstream(url, method, headers, AbortSignal.any([signal, deadline.signal]))
        if (!attempt && [500, 502, 503, 504].includes(response.status)) {
          await response.body?.cancel()
          continue
        }
        return { response, url }
      } catch (error) {
        signal.throwIfAborted()
        const timeout = deadline.signal.aborted || error.code === 'ETIMEDOUT'
        const transient = timeout || ['ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE'].includes(error.code)
        if (!attempt && transient) continue
        if (error instanceof MoyuError) throw error
        throw new MoyuError(timeout ? 'media-timeout' : 'media-connect', '媒体连接暂时不可用。')
      } finally { clearTimeout(timer) }
    }
  }

  async #serve(req, res) {
    if (req.headers.host !== LOOPBACK + ':' + req.socket.localPort) return end(res, 403)
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405, { allow: 'GET, HEAD' })
    const route = /^\/(media|frames)\/([A-Za-z0-9_-]{32})$/.exec(req.url)
    const ticket = route?.[2]
    const entry = this.#tickets.get(ticket)
    if (!entry || entry.expires <= this.now()) return end(res, 404)
    if (route[1] === 'frames') {
      // This document can decode only a ticket that the media server already serves.
      // Keep the CDN's response out of the HTML document and retain normal origin checks.
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
        'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'; media-src 'self'; frame-ancestors 'none'; base-uri 'none'" })
      return res.end(req.method === 'HEAD' ? undefined :
        '<!doctype html><meta charset="utf-8"><video muted playsinline preload="auto" src="/media/' + ticket + '"></video>')
    }
    const headers = {
      'accept-encoding': 'identity',
      referer: 'https://www.douyin.com/',
      'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    }
    if (req.headers.range !== undefined) {
      if (!validRange(req.headers.range)) return end(res, 416)
      headers.range = req.headers.range
      if (req.headers['if-range']) headers['if-range'] = req.headers['if-range']
    }
    const client = new AbortController()
    let upstreamStatus = null, reason
    res.once('finish', () => {
      entry.httpStatus = upstreamStatus
      entry.relayStatus = res.statusCode
      entry.reason = reason
    })
    res.once('close', () => client.abort())
    const signal = AbortSignal.any([client.signal, this.#lifetime.signal])
    let upstream
    try {
      const result = await this.#request(entry, req.method, headers, signal)
      upstream = result.response
      upstreamStatus = upstream.status
      if (upstream.status !== 200 && upstream.status !== 206) {
        if (upstream.status >= 500) reason = 'media-upstream'
        const range = upstream.headers.get('content-range')
        return end(res, upstream.status >= 400 ? upstream.status : 502,
          upstream.status === 416 && range ? { 'content-range': range } : {})
      }
      const type = upstream.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
      const encoding = upstream.headers.get('content-encoding')?.toLowerCase()
      if ((!type?.startsWith('video/') && type !== 'application/octet-stream') || (encoding && encoding !== 'identity')) {
        reason = 'media-format'
        return end(res, 502)
      }
      if (upstream.status === 206 && !/^bytes \d+-\d+\/(?:\d+|\*)$/.test(upstream.headers.get('content-range'))) {
        reason = 'media-range'
        return end(res, 502)
      }
      entry.preferred = result.url
      const forwarded = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
      for (const name of MEDIA_HEADERS) {
        const value = upstream.headers.get(name)
        if (value !== null) forwarded[name] = value
      }
      res.writeHead(upstream.status, forwarded)
      if (req.method === 'HEAD' || !upstream.body) return res.end()
      res.setTimeout(30_000, () => client.abort())
      await pipeline(Readable.fromWeb(upstream.body), res, { signal })
    } catch (error) {
      if (!signal.aborted) {
        reason = error instanceof MoyuError ? error.code : 'media-stream'
        if (res.headersSent) Object.assign(entry, { reason, httpStatus: upstreamStatus, relayStatus: 502 })
      }
      throw error
    } finally {
      client.abort()
      if (upstream?.body && !upstream.body.locked) await upstream.body.cancel().catch(() => {})
    }
  }

  async framePage(id) {
    const { url } = await this.address(id)
    return url.replace('/media/', '/frames/')
  }

  async dispose() {
    this.#lifetime.abort()
    this.#agent.destroy()
    this.#tickets.clear()
    this.#videos.clear()
    if (this.#listening) await this.#listening.catch(() => {})
    if (this.#server?.listening) {
      const closed = new Promise(resolve => this.#server.close(resolve))
      this.#server.closeAllConnections()
      await closed
    }
  }
}
