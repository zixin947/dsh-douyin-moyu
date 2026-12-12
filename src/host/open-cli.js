import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { parseComments } from './douyin.js'
import { MoyuError } from './errors.js'
import { business, cursorText, listCommand, parseCatalog } from './catalog.js'
import { SharedReads } from './reads.js'

const exec = promisify(execFile)
const name = 'douyin-open-cli'
const commentScope = 'user.video.list.info'
const signedOut = () => ({ status: 'login_required', loggedIn: false, user: null })
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value)
const installMessage = '未找到抖音开放 CLI。请先按官方指南安装 douyin-open-cli。'

function configuredCommand() {
  const override = process.env.DSH_DOUYIN_OPEN_CLI_PATH
  if (override) {
    if (!isAbsolute(override)) throw new MoyuError('invalid-config', 'DSH_DOUYIN_OPEN_CLI_PATH 需要使用绝对路径。')
    return { path: override, fallback: null }
  }
  if (process.platform === 'win32') {
    const executable = name + '.exe'
    return { path: process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, name, 'bin', executable) : executable,
      fallback: executable }
  }
  return { path: join(homedir(), '.local', 'bin', name), fallback: name }
}

function cliFailure(envelope) {
  const code = envelope?.error?.code
  const result = envelope?.data?.result ?? envelope?.data
  if (code === 'INVALID_ARGUMENT' && /^unknown command\b/i.test(envelope.error.message || '')) {
    return new MoyuError('cli-command-unavailable', '当前版本的抖音开放 CLI 不提供这项功能。')
  }
  if (code === 'API_ERROR' && String(result?.err_no) === '28001056') {
    return new MoyuError('cli-api-retired', '抖音开放平台已下线这项接口。重新扫码无法恢复。')
  }
  if (code === 'AUTH_REQUIRED') return new MoyuError('cli-auth-required', '抖音开放 CLI 需要重新扫码授权。')
  if (['AUTH_SCOPE_INSUFFICIENT', 'AUTH_SCOPE_REQUIRED'].includes(code)) {
    return new MoyuError('cli-scope-required', '当前授权缺少这项功能的权限，请补充授权。')
  }
  if (code === 'WRITE_OUTCOME_UNKNOWN') return new MoyuError('write-unconfirmed', '提交结果待核实，请先在抖音查看。')
  if (['REQUEST_FAILED', 'REQUEST_TIMEOUT', 'REQUEST_CANCELED'].includes(code)) {
    return new MoyuError('cli-network', '抖音开放平台连接失败，请稍后重试。')
  }
  if (code === 'AUTH_NO_PENDING') return new MoyuError('cli-no-pending', '当前没有待确认的抖音授权。')
  if (code === 'AUTH_REFRESH_FAILED') return new MoyuError('cli-refresh-failed', '抖音开放 CLI 暂时无法续期，请稍后重试。')
  if (code === 'AUTH_DEVICE_UNAVAILABLE') return new MoyuError('cli-device-unavailable', '抖音开放 CLI 暂时无法确认设备。')
  const details = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(code) ? { cliCode: code } : {}
  return new MoyuError('cli-failed', '抖音开放 CLI 未完成本次请求。', { details })
}

async function callCli(command, args, signal, direct) {
  const endpoint = await direct?.endpoint()
  const local = 'localhost,127.0.0.1,::1'
  const env = endpoint ? { ...process.env, HTTPS_PROXY: endpoint, https_proxy: endpoint,
    HTTP_PROXY: endpoint, http_proxy: endpoint, NO_PROXY: local, no_proxy: local } : process.env
  try {
    const upload = args[0] === 'video' && args[1].startsWith('upload')
    return await exec(command, args, { signal, timeout: upload ? 300_000 : 18_000, maxBuffer: 8 * 1024 * 1024, windowsHide: true,
      encoding: 'utf8', cwd: homedir(), env })
  } catch (error) {
    signal?.throwIfAborted()
    if (error.code === 'ENOENT') throw new MoyuError('cli-not-found', installMessage)
    if (error.killed) throw new MoyuError('cli-timeout', '抖音开放 CLI 请求超时，请稍后重试。')
    if (typeof error.code === 'number' && error.stdout) return { stdout: error.stdout, failed: true }
    throw new MoyuError('cli-exec-failed', '无法运行抖音开放 CLI。请检查安装位置和权限。')
  }
}

async function qrImage(path) {
  let file
  try {
    if (typeof path !== 'string' || !isAbsolute(path) || !/^douyin-login-[\w-]+\.png$/.test(basename(path)) ||
        await realpath(dirname(path)) !== await realpath(tmpdir())) throw Error('unexpected QR path')
    file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    const stat = await file.stat()
    if (!stat.isFile() || stat.size > 128 * 1024) throw Error('unexpected QR file')
    const data = await file.readFile()
    if (!data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) throw Error('invalid PNG')
    return 'data:image/png;base64,' + data.toString('base64')
  } catch {
    throw new MoyuError('cli-qr-unavailable', '无法显示抖音开放 CLI 的授权二维码。请重试。')
  } finally { await file?.close() }
}

function readComments(data, id, limit) {
  // 0.0.39 puts the OpenAPI result under data.result. Direct data is used by
  // other read-only CLI commands and handled for compatible releases.
  const result = data.result ?? data
  if (![0, '0'].includes(result?.err_no)) {
    const errNo = Number.isSafeInteger(result?.err_no) ? result.err_no : undefined
    throw new MoyuError('cli-comments-unavailable', '抖音开放平台未返回这个视频的评论。', { details: { errNo } })
  }
  const body = result.data
  const items = parseComments(body, id, limit)
  const cursor = body.cursor ?? body.next_cursor ?? body.page_token
  const more = [1, '1', true].includes(body.has_more)
  return { items, sort: 'likes_on_page', ...(more && cursor != null ? { next: cursorText(cursor) } : {}) }
}

export class OpenCli {
  #authQueue = Promise.resolve()
  #command
  #pending
  #nextPoll = 0
  #comments = new SharedReads(25_000)
  #removed = new Set()
  #account

  constructor(run, direct) {
    this.run = run ?? ((command, args, signal) => callCli(command, args, signal, direct))
  }

  async #call(args, signal) {
    signal?.throwIfAborted()
    const command = args.slice(0, 2).join(' ')
    if (this.#removed.has(command)) throw new MoyuError('cli-command-unavailable', '当前版本的抖音开放 CLI 不提供这项功能。')
    try { return await this.#execute(args, signal) }
    catch (error) {
      if (error.code === 'cli-command-unavailable') this.#removed.add(command)
      throw error
    }
  }

  async #execute(args, signal) {
    if (!this.#command) {
      const spec = configuredCommand()
      const output = await this.run(spec.path, args, signal).catch(error => {
        if (error.code !== 'cli-not-found' || !spec.fallback || spec.path === spec.fallback) throw error
        return this.run(spec.fallback, args, signal).then(value => ({ ...value, command: spec.fallback }))
      })
      this.#command = output.command ?? spec.path
      return this.#decode(output)
    }
    return this.#decode(await this.run(this.#command, args, signal))
  }

  #decode(output) {
    let envelope
    try {
      envelope = JSON.parse(output.stdout, (_key, value, context) =>
        typeof value === 'number' && !Number.isSafeInteger(value) && /^-?\d+$/.test(context?.source ?? '') ? context.source : value)
    } catch { throw new MoyuError('cli-format', '抖音开放 CLI 返回了无法读取的结果。') }
    if (envelope?.ok === false) throw cliFailure(envelope)
    if (output.failed || envelope?.ok !== true || !isObject(envelope.data)) {
      throw new MoyuError('cli-format', '抖音开放 CLI 返回了无法读取的结果。')
    }
    return envelope.data
  }

  #serializeAuth(work) {
    const result = this.#authQueue.then(work)
    this.#authQueue = result.catch(() => {})
    return result
  }

  async #readStatus(signal) {
    let state = await this.#call(['auth', 'status'], signal)
    if (state.missing_scopes?.includes(commentScope)) return { ...signedOut(), reason: 'scope-required' }
    if (state.logged_in !== true && (state.credential_status === 'expired' || state.reauthorization_reason === 'token_expired')) {
      // auth status only checks disk/Keychain. A normal read lets the official
      // client use its refresh token and persist the renewed credentials.
      try {
        await this.#call(['user', 'profile'], signal).catch(error => {
          if (!['cli-command-unavailable', 'cli-api-retired'].includes(error.code)) throw error
          // CLI 1.x retained this authenticated read. Discard the payload.
          return this.#call(['video', 'list', '--count', '1'], signal)
        })
      }
      catch (error) {
        if (error.code === 'cli-auth-required') return { ...signedOut(), reason: 'reauthorize' }
        if (error.code === 'cli-scope-required') return { ...signedOut(), reason: 'scope-required' }
        throw error
      }
      state = await this.#call(['auth', 'status'], signal)
    }
    if (state.logged_in === false) return signedOut()
    if (state.logged_in !== true) throw new MoyuError('cli-format', '无法确认抖音开放 CLI 的授权状态。')
    return { status: 'authenticated', loggedIn: true, user: typeof state.open_id === 'string' ? { id: state.open_id } : null }
  }

  async #status(signal) {
    const state = await this.#readStatus(signal)
    if (this.#account !== state.user?.id || !state.loggedIn) this.#comments.clear()
    this.#account = state.user?.id
    return state
  }

  status(signal) {
    return this.#serializeAuth(() => this.#status(signal))
  }

  login(signal) {
    return this.#serializeAuth(async () => {
      signal?.throwIfAborted()
      if (this.#pending?.expiresAt > Date.now()) return this.#pending
      this.#comments.clear()
      this.#account = undefined
      this.#pending = undefined
      const state = await this.#call(['auth', 'login', '--begin'], signal)
      if (state.logged_in === true || state.status === 'success') return this.#status(signal)
      const expiresAt = Date.parse(state.expires_at)
      if (state.status !== 'pending' || !(expiresAt > Date.now())) {
        throw new MoyuError('cli-qr-unavailable', '抖音开放 CLI 未提供有效的授权二维码。')
      }
      this.#nextPoll = this.#retryAt(state)
      this.#pending = { ...signedOut(), status: 'pending', expiresAt, qr: await qrImage(state.qr_image_path) }
      return this.#pending
    })
  }

  complete(signal) {
    return this.#serializeAuth(async () => {
      signal?.throwIfAborted()
      if (!this.#pending || this.#pending.expiresAt <= Date.now()) {
        this.#pending = undefined
        return this.#status(signal)
      }
      if (this.#nextPoll > Date.now()) return this.#pending
      const state = await this.#call(['auth', 'login', '--complete'], signal).catch(error => {
        if (error.code === 'cli-no-pending') return null
        throw error
      })
      if (state?.status === 'pending') {
        this.#nextPoll = this.#retryAt(state)
        return this.#pending
      }
      this.#pending = undefined
      return this.#status(signal)
    })
  }

  #retryAt(state) {
    return Date.now() + 1000 * (Number(state.retry_after_seconds) || 1)
  }

  async comments(id, limit, signal, cursor = '0', parentId) {
    const page = cursorText(cursor)
    // A server cursor advances by the entire requested page. Never discard
    // entries by rounding up a paginated caller's page size for the cache.
    const key = JSON.stringify([this.#account, id, parentId, page, limit])
    const result = await this.#comments.read(key, signal, async active => {
      const args = ['comment', parentId ? 'reply-list' : 'list', '--video-id', id]
      if (parentId) args.push('--comment-id', parentId)
      args.push('--page-size', String(limit), '--page-token', page)
      return readComments(await this.#call(args, active), id, limit)
    })
    if (result.next === page) return { items: result.items, sort: result.sort }
    return result
  }

  async catalog(options, signal) {
    return parseCatalog(await this.#call(listCommand(options), signal), options)
  }

  async videoText(id, signal) {
    const value = business(await this.#call(['video', 'text', '--video-id', id], signal))
    const text = value.high_quality_text ?? value.HighQualityText ?? value.text
    if (typeof text !== 'string' || !text.trim()) throw new MoyuError('text-unavailable', '该作品暂时没有可用的正文。')
    return text.trim().slice(0, 4000)
  }

  async profile(signal) {
    const before = await this.#call(['auth', 'status'], signal)
    const value = business(await this.#call(['user', 'profile'], signal))
    const user = value.UserInfo ?? value.user_info ?? value.user ?? value
    const nickname = user.nickname ?? user.Nickname ?? user.NickName
    const state = await this.#call(['auth', 'status'], signal)
    if (!state.logged_in || !state.open_id) throw new MoyuError('cli-auth-required', '请先确认抖音开放 CLI 授权。')
    if (before.open_id && before.open_id !== state.open_id) throw new MoyuError('account-changed', '抖音账号刚刚切换，请重新确认。')
    if (typeof nickname !== 'string' || !nickname.trim()) throw new MoyuError('account-unknown', '无法确认当前抖音账号。')
    return { id: state.open_id, nickname: nickname.trim().slice(0, 100) }
  }

  async reply(id, parent, text, signal) {
    const value = business(await this.#call(['comment', 'reply', '--video-id', id, '--comment-id', parent, '--text', text, '--yes'], signal))
    this.#comments.clear()
    const comment = value.comment ?? value.Comment ?? value
    const cid = comment.cid ?? comment.comment_id ?? comment.CommentId
    if (!cid || (comment.aweme_id != null && String(comment.aweme_id) !== id) ||
        (comment.text != null && comment.text !== text)) throw new MoyuError('write-unconfirmed', '回复结果待核实，请先在抖音查看。')
    return { status: 'submitted', commentId: String(cid) }
  }

  async upload(path, cover, signal) {
    const args = ['video', cover ? 'upload-image' : 'upload', '--file', path, '--yes']
    if (!cover) args.push('--retries', '0')
    const data = business(await this.#call(args, signal))
    const id = cover ? data.image?.image_id ?? data.image_id : data.video?.video_id ?? data.video_id
    if (typeof id !== 'string' || !id) throw new MoyuError('write-unconfirmed', '未能确认上传结果，请检查抖音。')
    return id
  }

  async publish(payload, signal) {
    const data = business(await this.#call(['video', 'publish', '--data', JSON.stringify(payload), '--yes'], signal))
    const id = data.item_id ?? data.ItemId ?? data.aweme_id ?? data.item?.item_id
    if (!id) throw new MoyuError('write-unconfirmed', '投稿结果待核实，请先查看作品列表。')
    return { status: 'submitted', itemId: String(id) }
  }

  dispose() { this.#comments.clear() }
}
