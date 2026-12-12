// A cancelled consumer does not cancel a read still needed by another consumer.
export class SharedReads {
  #jobs = new Map()
  #cache = new Map()

  constructor(ttl = 0, capacity = 64) {
    this.ttl = ttl
    this.capacity = capacity
  }

  async read(key, signal, work) {
    signal.throwIfAborted()
    const cached = this.#cache.get(key)
    if (cached?.until > Date.now()) return cached.value
    this.#cache.delete(key)
    let job = this.#jobs.get(key)
    if (!job) {
      const controller = new AbortController()
      job = { controller, users: 0 }
      this.#jobs.set(key, job)
      job.promise = Promise.resolve().then(() => {
        controller.signal.throwIfAborted()
        return work(controller.signal)
      }).then(value => {
        if (this.ttl && !controller.signal.aborted) {
          this.#cache.set(key, { until: Date.now() + this.ttl, value })
          if (this.#cache.size > this.capacity) this.#cache.delete(this.#cache.keys().next().value)
        }
        return value
      }).finally(() => {
        if (this.#jobs.get(key) === job) this.#jobs.delete(key)
      })
    }
    job.users++
    const cancelled = Promise.withResolvers()
    const cancel = () => cancelled.reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    try {
      return await Promise.race([job.promise, cancelled.promise])
    } finally {
      signal.removeEventListener('abort', cancel)
      if (--job.users === 0 && this.#jobs.get(key) === job) {
        this.#jobs.delete(key)
        job.controller.abort()
      }
    }
  }

  clear() {
    for (const job of this.#jobs.values()) job.controller.abort()
    this.#jobs.clear()
    this.#cache.clear()
  }
}
