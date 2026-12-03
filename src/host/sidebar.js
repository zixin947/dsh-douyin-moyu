import { randomUUID } from 'node:crypto'
import { MoyuError } from './errors.js'
import { sessionKey } from './history.js'

// Each session has one current recommendation. A hidden or closed tab catches
// up when reopened. A cursor identifies an observation, not another session.
export class SidebarPush {
  #latest = new Map()
  #waiting = new Map()
  #lifetime = new AbortController()

  constructor(waitMs = 20_000) { this.waitMs = waitMs }

  publish(session, clip, reason = '') {
    sessionKey(session)
    this.#lifetime.signal.throwIfAborted()
    const push = { id: randomUUID(), clip, reason, createdAt: Date.now() }
    this.#latest.delete(session)
    this.#latest.set(session, push)
    if (this.#latest.size > 128) this.#latest.delete(this.#latest.keys().next().value)
    for (const finish of this.#waiting.get(session) || []) finish(push)
    return { status: 'available', pushId: push.id, awemeId: clip.awemeId }
  }

  async wait(session, after, signal, immediate = false) {
    sessionKey(session)
    if (after != null && (typeof after !== 'string' || after.length > 64)) throw new MoyuError('invalid-input', '推荐游标无效。')
    const active = signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal
    active.throwIfAborted()
    const last = this.#latest.get(session)
    if (last && last.id !== after && Date.now() - last.createdAt < 15 * 60_000) return { push: last }
    if (immediate) return { push: null }
    const group = this.#waiting.get(session) || new Set()
    this.#waiting.set(session, group)
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer)
        active.removeEventListener('abort', abort)
        group.delete(finish)
        if (!group.size) this.#waiting.delete(session)
      }
      const finish = push => { clean(); resolve({ push }) }
      const abort = () => { clean(); reject(active.reason) }
      const timer = setTimeout(() => finish(null), this.waitMs)
      group.add(finish)
      active.addEventListener('abort', abort, { once: true })
    })
  }

  wake() {
    for (const group of this.#waiting.values()) for (const finish of group) finish(null)
  }

  dispose() { this.#lifetime.abort(); this.#latest.clear() }
}
