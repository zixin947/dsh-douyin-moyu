import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { open, realpath } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import { parseComments } from './douyin.js'
import { MoyuError } from './errors.js'

const exec = promisify(execFile)
const name = 'douyin-open-cli'
const commentScope = 'user.video.list.info'
const signedOut = () => ({ status: 'login_required', loggedIn: false, user: null })
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value)
const isAuthError = code => ['AUTH_REQUIRED', 'AUTH_SCOPE_INSUFFICIENT', 'AUTH_SCOPE_REQUIRED'].includes(code)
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
  if (isAuthError(code)) return new MoyuError('cli-auth-required', '请在侧栏重新完成抖音开放 CLI 授权。')
  if (code === 'AUTH_NO_PENDING') return new MoyuError('cli-no-pending', '当前没有待确认的抖音授权。')
  if (code === 'AUTH_REFRESH_FAILED') return new MoyuError('cli-refresh-failed', '抖音开放 CLI 暂时无法续期，请稍后重试。')
  if (code === 'AUTH_DEVICE_UNAVAILABLE') return new MoyuError('cli-device-unavailable', '抖音开放 CLI 暂时无法确认设备。')
  const details = typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,60}$/.test(code) ? { cliCode: code } : {}
  return new MoyuError('cli-failed', '抖音开放 CLI 未完成本次请求。', { details })
}

async function callCli(command, args, signal) {
  try {
    return await exec(command, args, { signal, timeout: 18_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
      encoding: 'utf8', cwd: homedir() })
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
  return { items: parseComments(result.data, id, limit), sort: 'likes_on_page' }
}

export class OpenCli {
  #authQueue = Promise.resolve()
  #command
  #pending
  #nextPoll = 0

  constructor(run = callCli) {
    this.run = run
  }

  async #call(args, signal) {
    signal?.throwIfAborted()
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

  async #status(signal) {
    let state = await this.#call(['auth', 'status'], signal)
    if (state.missing_scopes?.includes(commentScope)) return signedOut()
    if (state.logged_in !== true && (state.credential_status === 'expired' || state.reauthorization_reason === 'token_expired')) {
      // auth status only checks disk/Keychain. A normal read lets the official
      // client use its refresh token and persist the renewed credentials.
      try { await this.#call(['user', 'profile'], signal) }
      catch (error) { if (error.code === 'cli-auth-required') return signedOut(); throw error }
      state = await this.#call(['auth', 'status'], signal)
    }
    if (state.logged_in === false) return signedOut()
    if (state.logged_in !== true) throw new MoyuError('cli-format', '无法确认抖音开放 CLI 的授权状态。')
    return { status: 'authenticated', loggedIn: true, user: typeof state.open_id === 'string' ? { id: state.open_id } : null }
  }

  status(signal) { return this.#serializeAuth(() => this.#status(signal)) }

  login(signal) {
    return this.#serializeAuth(async () => {
      signal?.throwIfAborted()
      if (this.#pending?.expiresAt > Date.now()) return this.#pending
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

  async comments(id, limit, signal) {
    return readComments(await this.#call(['comment', 'list', '--video-id', id, '--page-size', String(limit), '--page-token', '0'], signal), id, limit)
  }
}
