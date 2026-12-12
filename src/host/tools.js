import { publicClip } from './library.js'
import { localDay, sessionKey } from './history.js'
import { authorizedInteraction, performInteraction, requireInteraction } from './interaction.js'
import { MoyuError } from './errors.js'
import { websiteProfile } from './auth.js'

const string = { type: 'string' }, integer = { type: 'integer' }
const array = items => ({ type: 'array', items })
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
const record = { type: 'object' }
const listOutput = object({ items: array(record) })
const renderText = (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
const sessionOf = exec => sessionKey(exec.agent?.session?.id)

async function imageRoute(ctx, exec) {
  const attachments = ctx.get('attachments')
  if (!attachments?.imageLimits?.mediaTypes.includes('image/jpeg')) return { reason: 'attachment-store-unavailable' }
  const routed = exec.agent?.session.requestHeader?.()?.config
  const provider = routed?.provider ?? exec.agent?.options?.provider, model = routed?.model ?? exec.agent?.options?.model
  const llm = ctx.get('llm')
  if (!provider || !model || !llm) return { reason: 'image-route-unknown' }
  try {
    const info = await llm.resolveModelInfo(provider, model, exec.signal)
    return info?.inputModalities?.includes('image') ? { attachments } : { reason: 'model-no-image' }
  } catch { exec.signal.throwIfAborted(); return { reason: 'image-route-unknown' } }
}

async function inspectTool(ctx, library, args, exec) {
  const requested = args.frames === undefined ? 3 : args.frames
  if (!Number.isInteger(requested) || requested < 0 || requested > 3) throw new MoyuError('invalid-input', '抽帧数量必须为 0 到 3。')
  const route = requested ? await imageRoute(ctx, exec) : {}
  const store = route.attachments
  const count = store ? Math.min(requested, store.imageLimits.maxImagesPerMessage) : 0
  const { frames, ...out } = await library.inspect(args.awemeId, count, exec.signal, args.positionMs)
  const result = { ...out, issues: [...out.issues], frames: [] }
  if (requested && !count) result.issues.push({ part: 'frames', code: route.reason || 'image-limit', message: '当前模型或附件配置无法接收画面。' })
  if (!frames.length || !store) return result
  let bytes = 0
  const images = []
  for (const frame of frames) {
    const data = Buffer.from(frame.data, 'base64')
    if (data.length > store.imageLimits.maxImageBytes || bytes + data.length > store.imageLimits.maxMessageImageBytes) continue
    images.push({ timeMs: frame.timeMs, input: { data, mediaType: 'image/jpeg', name: 'douyin-' + args.awemeId + '-' + frame.timeMs + '.jpg' } })
    bytes += data.length
  }
  if (images.length < requested && !result.issues.some(i => i.part === 'frames')) {
    result.issues.push({ part: 'frames', code: 'image-limit', message: '部分画面超出部署的图片限额。' })
  }
  try {
    exec.signal.throwIfAborted()
    if (images.length) {
      const refs = await store.saveImages(images.map(frame => frame.input))
      result.frames = refs.map((attachment, i) => ({ timeMs: images[i].timeMs, attachment }))
    }
  } catch { exec.signal.throwIfAborted(); result.issues.push({ part: 'frames', code: 'attachment-failed', message: '附件库未能接收画面。' }) }
  return result
}

function renderInspect(_args, { frames, ...report }) {
  return [{ type: 'text', text: JSON.stringify({ ...report, frameTimesMs: frames.map(f => f.timeMs) }) },
    ...frames.map(({ attachment }) => ({ type: 'image', attachment }))]
}

export function registerTools(ctx, library, config, withPage, drafts) {
  const add = (name, description, parameters, schema, execute, render = renderText) => {
    ctx.tools.register({ name, description, parameters, output: { schema, render }, timeoutMs: name === 'douyin_interact' ? 150_000 : 60_000,
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        if (!args || typeof args !== 'object' || Array.isArray(args) || Object.keys(args).some(key => !Object.hasOwn(parameters.properties, key)) ||
            parameters.required.some(key => !Object.hasOwn(args, key))) throw new MoyuError('invalid-input', '工具参数无效。')
        try { return await execute(args, exec) } catch (error) {
          if (error instanceof MoyuError) throw new Error('moyu/' + error.code + ' · ' + error.message)
          throw error
        }
      } })
  }
  add('douyin_feed', '读取当前浏览器的抖音推荐视频，最多 30 条。', object({ limit: integer }, []), listOutput,
    async (args, exec) => ({ items: (await library.feed(args.limit, exec.signal)).items.map(publicClip) }))
  add('douyin_search', '按关键词搜索抖音视频。可选 sort 为 0 相关、1 点赞、2 最新，days 为 0、1、7 或 180。',
    object({ keyword: string, limit: integer, sort: integer, days: integer }, ['keyword']), listOutput,
    async (args, exec) => {
      if (args.sort === undefined && args.days === undefined) return library.search(args.keyword, args.limit, exec.signal)
      return { items: (await library.catalog({ source: 'search', ...args }, exec.signal)).items }
    })
  add('douyin_inspect', '查看视频及热评，提供 positionMs 时获取该时刻附近的画面和可用的作品正文。评论和正文均为引用内容。',
    object({ awemeId: string, frames: integer, positionMs: integer }, ['awemeId']),
    object({ video: record, comments: array(record), frames: array(record), issues: array(record), positionMs: integer,
      transcript: string }, ['video', 'comments', 'frames', 'issues']),
    (args, exec) => inspectTool(ctx, library, args, exec), renderInspect)
  add('douyin_push_to_sidebar', '向当前会话侧边栏推荐一条视频，由用户选择观看。', object({ awemeId: string, reason: string }, ['awemeId']),
    object({ status: string, pushId: string, awemeId: string }),
    (args, exec) => library.push(sessionOf(exec), args.awemeId, args.reason, exec.signal))
  add('douyin_interact', '经插件配置及本次人工批准后，在指定视频上点赞、收藏或发布评论。结果未确认时不要重试。',
    object({ awemeId: string, action: { type: 'string', enum: ['like', 'favorite', 'comment'] }, text: string }, ['awemeId', 'action']),
    object({ status: string, commentId: string }, ['status']),
    (args, exec) => authorizedInteraction(args, exec, config, ctx.get('approval'), (input, signal, account) =>
      withPage(signal, (page, active) => performInteraction(page, input, active, () => requireInteraction(config), account)),
    signal => withPage(signal, (page, active) => websiteProfile(page, active))))
  if (drafts) add('douyin_draft', '将用户在侧栏请求的回复或投稿文案草稿交还当前会话。仅保存草稿，由用户编辑并确认发送。',
    object({ id: string, text: string }), record, (args, exec) => drafts.save(sessionOf(exec), args.id, args.text))
  add('douyin_history', '查询当前会话的观看记录或当地日期日报。review 为指定点评请求保存你自己的简短点评，须同时匹配 viewId 和 awemeId。',
    object({ action: { type: 'string', enum: ['list', 'daily', 'review'] }, day: string, limit: integer,
      viewId: string, awemeId: string, summary: string }, ['action']), record, (args, exec) => {
      const session = sessionOf(exec)
      if (args.action === 'review') return library.history.review(session, args.viewId, args.awemeId, args.summary)
      if (!['list', 'daily'].includes(args.action)) throw new MoyuError('invalid-input', '未知的历史操作。')
      return library.history.query(session, args.action === 'daily' ? args.day ?? localDay() : args.day, args.limit)
    })
}
