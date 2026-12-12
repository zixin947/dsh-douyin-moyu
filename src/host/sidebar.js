import { randomUUID } from 'node:crypto'
import { MoyuError } from './errors.js'
import { sessionKey } from './history.js'

// A delivery cursor is not an acknowledgement. A reopened tab can still
// retrieve earlier recommendations that the user did not watch or dismiss.
export class SidebarPush {
  #queues = new Map()
  #waiting = new Map()
  #lifetime = new AbortController()

  constructor(waitMs = 20_000) { this.waitMs = waitMs }

  list(session) {
    sessionKey(session)
    const items = (this.#queues.get(session) ?? []).filter(row => Date.now() - row.createdAt < 15 * 60_000)
    if (items.length) this.#queues.set(session, items)
    else this.#queues.delete(session)
    return items
  }

  acknowledge(session, id) {
    if (typeof id !== 'string' || !id || id.length > 64) throw new MoyuError('invalid-input', '推荐标识无效。')
    const queue = this.list(session).filter(item => item.id !== id)
    if (queue.length) this.#queues.set(session, queue)
    else this.#queues.delete(session)
    for (const finish of this.#waiting.get(session) || []) finish(null)
    return { queue }
  }

  publish(session, clip, reason = '') {
    sessionKey(session)
    this.#lifetime.signal.throwIfAborted()
    const queue = this.list(session)
    const known = queue.find(row => row.clip.awemeId === clip.awemeId)
    if (known) return { status: 'available', pushId: known.id, awemeId: clip.awemeId }
    const push = { id: randomUUID(), clip, reason, createdAt: Date.now() }
    this.#queues.delete(session)
    this.#queues.set(session, [...queue, push].slice(-30))
    if (this.#queues.size > 128) this.#queues.delete(this.#queues.keys().next().value)
    for (const finish of this.#waiting.get(session) || []) finish(push)
    return { status: 'available', pushId: push.id, awemeId: clip.awemeId }
  }

  async wait(session, after, signal, immediate = false) {
    sessionKey(session)
    if (after != null && (typeof after !== 'string' || after.length > 64)) throw new MoyuError('invalid-input', '推荐游标无效。')
    const active = signal ? AbortSignal.any([signal, this.#lifetime.signal]) : this.#lifetime.signal
    active.throwIfAborted()
    const queue = this.list(session)
    const next = queue[queue.findIndex(item => item.id === after) + 1]
    if (next) return { push: next }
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

  dispose() { this.#lifetime.abort(); this.#queues.clear() }
}
