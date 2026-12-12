import { EventEmitter } from 'node:events'
import { disconnected, MoyuError } from './errors.js'
import { MAX_CDP_FRAME_BYTES } from './read-limits.js'

// Chromium's private debugging pipe uses NUL-delimited UTF-8 JSON on fd 3/4.
// Flat target sessions multiplex through the same pipe. No debugging port is opened.
export class CdpConnection {
  #nextId = 0
  #pending = new Map()
  #events = new EventEmitter()
  #lifetime = new AbortController()
  #parts = []
  #size = 0

  constructor(input, output, { timeoutMs = 10_000 } = {}) {
    this.input = input
    this.output = output
    this.timeoutMs = timeoutMs
    this.signal = this.#lifetime.signal
    input.on('data', chunk => this.#receive(chunk))
    for (const stream of [input, output]) {
      stream.on('error', () => this.close())
      stream.once('close', () => this.close())
    }
    input.once('end', () => this.close())
  }

  #receive(chunk) {
    if (this.signal.aborted) return
    let start = 0
    while (start < chunk.length) {
      const end = chunk.indexOf(0, start)
      const part = chunk.subarray(start, end < 0 ? chunk.length : end)
      this.#size += part.length
      if (this.#size > MAX_CDP_FRAME_BYTES) return this.close()
      this.#parts.push(part)
      if (end < 0) return
      let message
      try {
        const packet = this.#parts.length === 1 ? part : Buffer.concat(this.#parts, this.#size)
        this.#parts = []
        this.#size = 0
        message = JSON.parse(packet.toString('utf8'))
      } catch {
        return this.close()
      }
      if (message?.id !== undefined) {
        const call = this.#pending.get(message.id)
        if (message.error) call?.reject(new MoyuError('cdp-error', '浏览器未能执行 ' + call.method + '。'))
        else call?.resolve(message.result)
      } else if (typeof message?.method === 'string') {
        this.#events.emit((message.sessionId || '') + ':' + message.method, message.params || {})
      }
      start = end + 1
    }
  }

  send(method, params = {}, { sessionId, signal, timeoutMs = this.timeoutMs } = {}) {
    return new Promise((resolve, reject) => {
      this.signal.throwIfAborted()
      signal?.throwIfAborted()
      const id = ++this.#nextId
      const abort = () => call.reject(signal.reason)
      const timer = setTimeout(() => call.reject(new MoyuError('timeout', '浏览器操作超时。')), timeoutMs)
      const release = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
        return this.#pending.delete(id)
      }
      const call = {
        method,
        resolve: value => { if (release()) resolve(value) },
        reject: error => { if (release()) reject(error) },
      }
      this.#pending.set(id, call)
      signal?.addEventListener('abort', abort, { once: true })
      try {
        this.output.write(JSON.stringify({ id, method, params, sessionId }) + '\0', err => {
          if (err) this.close()
        })
      } catch {
        this.close()
      }
    })
  }

  on(method, listener, sessionId = '') {
    const event = sessionId + ':' + method
    this.#events.on(event, listener)
    return () => this.#events.off(event, listener)
  }

  close() {
    if (this.signal.aborted) return
    const error = disconnected()
    this.#lifetime.abort(error)
    for (const call of this.#pending.values()) call.reject(error)
    this.#events.removeAllListeners()
    this.#parts = []
    this.#size = 0
    this.input.destroy()
    this.output.destroy()
  }
}

export class BrowserPage {
  #listeners = new Set()

  constructor(connection, targetId, sessionId) {
    this.connection = connection
    this.targetId = targetId
    this.sessionId = sessionId
    this.lifetime = new AbortController()
    this.signal = AbortSignal.any([connection.signal, this.lifetime.signal])
    this.offDetach = connection.on('Target.detachedFromTarget', event => {
      if (event.sessionId === sessionId) this.detach()
    })
  }

  detach() {
    this.offDetach()
    for (const off of this.#listeners) off()
    this.lifetime.abort(disconnected())
  }

  send(method, params = {}, signal, timeoutMs) {
    return this.connection.send(method, params, { timeoutMs,
      sessionId: this.sessionId,
      signal: signal ? AbortSignal.any([this.signal, signal]) : this.signal,
    })
  }

  on(method, listener) {
    this.signal.throwIfAborted()
    const unsubscribe = this.connection.on(method, listener, this.sessionId)
    const off = () => {
      unsubscribe()
      this.#listeners.delete(off)
    }
    this.#listeners.add(off)
    return off
  }

  async evaluate(expression, signal) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true,
    }, signal)
    if (exceptionDetails) throw new MoyuError('page-error', '页面未能完成操作。')
    return result.value
  }

  async navigate(url, signal, timeoutMs) {
    const result = await this.send('Page.navigate', { url }, signal, timeoutMs)
    if (result.errorText || result.isDownload) {
      const reason = /^net::ERR_[A-Z0-9_]+$/.test(result.errorText) ? '（' + result.errorText + '）' : ''
      const transient = /^net::ERR_(?:CONNECTION_(?:CLOSED|RESET|REFUSED|TIMED_OUT|FAILED)|NETWORK_CHANGED|INTERNET_DISCONNECTED|TIMED_OUT|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED)$/
      const details = transient.test(result.errorText) ? { networkCode: result.errorText } : {}
      throw new MoyuError('navigation-failed', '浏览器未能打开页面' + reason + '。', { details })
    }
  }
}
