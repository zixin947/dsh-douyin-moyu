import { randomUUID } from 'node:crypto'
import { mkdtemp, open, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { MoyuError } from './errors.js'
import { sessionKey } from './history.js'
import { requireInteraction } from './interaction.js'
import { idOf, limitOf } from './library.js'

const expired = () => new MoyuError('action-expired', '这项操作已失效，请重新预览。')
const invalid = () => new MoyuError('invalid-input', '请检查上传文件、可见范围和正文。')
const changed = () => new MoyuError('account-changed', '抖音账号已切换，请重新预览并确认。')
const maxAge = 15 * 60_000

function fileInfo(file, cover) {
  if (!file || typeof file.name !== 'string' || !file.name || file.name.length > 256 ||
      /[\\/\x00-\x1f]/.test(file.name)) throw invalid()
  const ext = extname(file.name).toLowerCase()
  const allowed = cover ? ['.png', '.jpg', '.jpeg', '.webp'] : ['.mp4', '.mov', '.m4v', '.webm']
  if (!allowed.includes(ext) || !Number.isSafeInteger(file.size) || file.size <= 0 ||
      file.size > (cover ? 16 : 1024) * 1024 * 1024) throw invalid()
  return { name: file.name, size: file.size, ext, offset: 0 }
}

function message(value, limit) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\x00')) throw invalid()
  return value.trim()
}

function checkEnabled(config, type) {
  if (type === 'reply') return requireInteraction(config)
  if (!config.allowPublishing) throw new MoyuError('publishing-disabled', '请先在插件设置中开启视频投稿。')
}

// Only renderer-selected bytes can be staged. Neither agents nor RPC callers
// can nominate a file on the Host. A plan binds its content, account and session.
export class ConfirmedActions {
  #plans = new Map()
  #timer
  #closed = false

  constructor(cli, config) {
    this.cli = cli
    this.config = config
  }

  async preview(type, params, signal) {
    const session = sessionKey(params.sessionId)
    checkEnabled(this.config, type)
    const text = message(params.text, type === 'reply' ? 300 : 1000)
    const plan = { session, type, text, stage: 'preview' }
    if (type === 'reply') {
      plan.awemeId = idOf(params.awemeId)
      plan.commentId = idOf(params.commentId)
    } else {
      plan.video = fileInfo(params.video, false)
      if (params.cover) plan.cover = fileInfo(params.cover, true)
      plan.visibility = limitOf(params.visibility, 2, 1, 0)
    }
    const account = await this.cli.profile(signal)
    signal.throwIfAborted()
    checkEnabled(this.config, type)
    if (this.#closed || this.#plans.size >= 16) throw new MoyuError('action-busy', '请先关闭其他待确认的操作。')
    plan.account = account.id
    plan.expires = Date.now() + maxAge
    const id = randomUUID()
    this.#plans.set(id, plan)
    this.#timer ??= setInterval(() => {
      for (const [key, entry] of this.#plans) {
        if (!entry.busy && entry.expires <= Date.now()) void this.#remove(key).catch(() => {})
      }
    }, 60_000).unref()
    return { id, account: account.nickname + ' · ' + account.id.slice(-6), text }
  }

  #get({ id, sessionId }) {
    const plan = this.#plans.get(id)
    if (!plan || plan.session !== sessionKey(sessionId) || plan.expires <= Date.now()) throw expired()
    return plan
  }

  async #remove(id, plan = this.#plans.get(id)) {
    this.#plans.delete(id)
    if (plan?.dir) await rm(plan.dir, { recursive: true, force: true })
  }

  async cancel(params) {
    const plan = this.#get(params)
    if (!plan.busy) await this.#remove(params.id)
    return { cancelled: !plan.busy }
  }

  async stage(params, signal) {
    const plan = this.#get(params)
    checkEnabled(this.config, 'publish')
    if (plan.type !== 'publish' || plan.stage !== 'preview' || plan.busy ||
        !['video', 'cover'].includes(params.part)) throw invalid()
    const file = plan[params.part]
    if (!file || file.offset !== params.offset || typeof params.bytes !== 'string' ||
        params.bytes.length > 524288 || !/^[A-Za-z0-9+/]+={0,2}$/.test(params.bytes)) throw invalid()
    const bytes = Buffer.from(params.bytes, 'base64')
    if (!bytes.length || file.offset + bytes.length > file.size) throw invalid()
    plan.busy = true
    try {
      plan.dir ??= await mkdtemp(join(tmpdir(), 'moyu-publish-'))
      signal.throwIfAborted()
      if (this.#closed) throw expired()
      file.path = join(plan.dir, params.part + file.ext)
      const handle = await open(file.path, file.offset ? 'a' : 'wx', 0o600)
      try { await handle.writeFile(bytes, { signal }) } finally { await handle.close() }
      file.offset += bytes.length
      plan.expires = Date.now() + maxAge
      return { offset: file.offset }
    } catch (error) {
      await this.#remove(params.id, plan)
      throw error
    } finally { plan.busy = false }
  }

  async confirm(params, signal) {
    const plan = this.#get(params)
    const { step, confirmed } = params
    if (confirmed !== true || plan.busy || !['reply', 'upload', 'publish'].includes(step)) throw expired()
    if ((plan.type === 'reply') !== (step === 'reply')) throw expired()
    if (plan.stage !== (step === 'publish' ? 'uploaded' : 'preview')) throw expired()
    if (step === 'upload' && [plan.video, plan.cover].some(file => file && file.offset !== file.size)) throw invalid()
    plan.busy = true
    const guard = async () => {
      checkEnabled(this.config, plan.type)
      const account = await this.cli.profile(signal)
      signal.throwIfAborted()
      if (account.id !== plan.account) throw changed()
      if (this.#closed || this.#get(params) !== plan) throw expired()
      checkEnabled(this.config, plan.type)
    }
    try {
      await guard()
      plan.stage = 'sending'
      if (step === 'upload') {
        plan.mediaId = await this.cli.upload(plan.video.path, false, signal)
        if (plan.cover) {
          await guard()
          plan.coverId = await this.cli.upload(plan.cover.path, true, signal)
        }
        await rm(plan.dir, { recursive: true, force: true })
        plan.dir = undefined
        plan.stage = 'uploaded'
        plan.expires = Date.now() + maxAge
        return { status: 'uploaded' }
      }
      const result = step === 'reply'
        ? await this.cli.reply(plan.awemeId, plan.commentId, plan.text, signal)
        : await this.cli.publish({ video_id: plan.mediaId, text: plan.text, private_status: plan.visibility,
          ...(plan.coverId ? { custom_cover_image_url: plan.coverId } : {}) }, signal)
      plan.stage = 'submitted'
      return result
    } catch (error) {
      if (plan.stage === 'sending') {
        plan.stage = 'unconfirmed'
        if (['interaction-disabled', 'publishing-disabled', 'account-changed', 'cli-rejected',
          'cli-auth-required', 'cli-scope-required'].includes(error.code)) throw error
        throw new MoyuError('write-unconfirmed', '无法确认提交结果，请先在抖音核实，避免重复操作。')
      }
      throw error
    } finally {
      plan.busy = false
      if (step !== 'upload' || plan.stage !== 'uploaded') await this.#remove(params.id)
    }
  }

  async dispose() {
    this.#closed = true
    clearInterval(this.#timer)
    await Promise.all([...this.#plans.keys()].map(id => this.#remove(id)))
  }
}

export class SessionDrafts {
  #records = new Map()
  begin(session, type) {
    sessionKey(session)
    if (!['reply', 'title'].includes(type)) throw invalid()
    const id = randomUUID()
    this.#records.set(id, { session, type, expires: Date.now() + 5 * 60_000 })
    if (this.#records.size > 64) this.#records.delete(this.#records.keys().next().value)
    return { id }
  }
  #get(session, id) {
    const draft = this.#records.get(id)
    if (draft?.session !== sessionKey(session) || draft.expires <= Date.now()) throw expired()
    return draft
  }
  save(session, id, value) {
    const draft = this.#get(session, id)
    if (draft.text) throw expired()
    draft.text = message(value, draft.type === 'reply' ? 300 : 1000)
    return { saved: true }
  }
  read(session, id) {
    const draft = this.#get(session, id)
    return { text: draft.text || null }
  }
}
