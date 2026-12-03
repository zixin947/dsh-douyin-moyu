import { getFeed, getComments, searchTerm, searchVideos, videoDetail, validAwemeId } from './douyin.js'
import { captureFrames } from './frames.js'
import { WatchHistory, sessionKey, viewKey } from './history.js'
import { SidebarPush } from './sidebar.js'
import { MoyuError } from './errors.js'

export function limitOf(value, max, fallback = 20, min = 1) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < min || value > max) throw new MoyuError('invalid-input', '条数必须为 ' + min + ' 到 ' + max + ' 的整数。')
  return value
}

export function idOf(value) {
  if (!validAwemeId(value)) throw new MoyuError('invalid-input', '视频 ID 必须是十进制字符串。')
  return value
}

export function publicClip(clip) {
  return { awemeId: clip.awemeId, title: clip.title.slice(0, 600), desc: clip.desc.slice(0, 600),
    author: { id: String(clip.author.id || '').slice(0, 192), nickname: clip.author.nickname.slice(0, 128) },
    duration: clip.duration, stats: clip.stats, watchUrl: clip.watchUrl }
}

function issue(part, error) {
  return { part, code: error instanceof MoyuError ? error.code : 'unavailable',
    message: error instanceof MoyuError ? error.message : '暂时无法取得这项内容。' }
}

export function createLibrary({ withPage, media, dir, history = new WatchHistory(dir), pushes = new SidebarPush(),
  readers = { getFeed, getComments, searchVideos, videoDetail, captureFrames } }) {
  const clips = new Map()
  function remember(items) {
    media.remember(items)
    for (const clip of items) {
      clips.delete(clip.awemeId)
      clips.set(clip.awemeId, { clip, time: Date.now() })
      if (clips.size > 256) clips.delete(clips.keys().next().value)
    }
  }
  async function detail(id, signal) {
    idOf(id)
    signal.throwIfAborted()
    const known = clips.get(id)
    if (known && Date.now() - known.time < 15 * 60_000) return known.clip
    const clip = await withPage(signal, (p, s) => readers.videoDetail(p, id, s))
    if (clip?.awemeId !== id) throw new MoyuError('video-unavailable', '官网未提供指定视频。')
    remember([clip])
    return clip
  }
  function cardWithoutMedia(id) {
    const known = clips.get(id)
    return known && !known.clip.videoUrl && !known.checkedMedia && Date.now() - known.time < 15 * 60_000 ? known : null
  }
  async function mediaAddress(id, signal) {
    idOf(id)
    if (cardWithoutMedia(id)) {
      // A rendered recommendation can link to a video before its CDN source is
      // loaded. Look up only the selected, already observed card on its own page.
      await withPage(signal, async (page, active) => {
        const current = cardWithoutMedia(id)
        if (!current) return
        const full = await readers.videoDetail(page, id, active)
        active.throwIfAborted()
        if (full?.awemeId !== id) throw new MoyuError('video-unavailable', '官网未提供指定视频。')
        if (full.videoUrl) remember([{ ...current.clip, videoUrl: full.videoUrl, coverUrl: full.coverUrl || current.clip.coverUrl }])
        else current.checkedMedia = true
      }, { activeInHeadless: true })
    }
    return media.address(id)
  }
  async function inspect(id, frameCount, signal) {
    const count = limitOf(frameCount, 3, 3, 0)
    const clip = await detail(id, signal)
    const issues = []
    let comments = [], frames = []
    try {
      const response = await withPage(signal, (p, s) => readers.getComments(p, id, 8, s))
      comments = response.items.map(c => ({ ...c, text: c.text.slice(0, 400) }))
    } catch (error) {
      signal.throwIfAborted()
      if (error.code === 'verification-required') throw error
      issues.push(issue('comments', error))
    }
    if (count) {
      try {
        media.remember([clip])
        const frameUrl = await media.framePage(id)
        frames = await withPage(signal, (p, s) => readers.captureFrames(p, frameUrl, count, s), { decodeVideo: true })
        if (frames.length < count) issues.push({ part: 'frames', code: 'partial', message: '仅取得部分采样画面。' })
      } catch (error) { signal.throwIfAborted(); issues.push(issue('frames', error)) }
    }
    return { video: publicClip(clip), comments, frames, issues }
  }
  return {
    history, pushes, inspect, mediaAddress,
    officialVideo(id) {
      if (!clips.has(idOf(id))) throw new MoyuError('video-unavailable', '请先在推荐中选择要观看的视频。')
      return 'https://www.douyin.com/video/' + id
    },
    async feed(limit, signal) {
      const n = limitOf(limit, 30)
      const result = await withPage(signal, (p, s, displayed) => readers.getFeed(p, n, s, displayed), { activeInHeadless: true, feed: true })
      signal.throwIfAborted()
      remember(result.items)
      return result
    },
    async search(keyword, limit, signal) {
      const n = limitOf(limit, 30)
      const term = searchTerm(keyword)
      const result = await withPage(signal, (p, s) => readers.searchVideos(p, term, n, s))
      signal.throwIfAborted()
      remember(result.items)
      return { items: result.items.map(publicClip) }
    },
    async push(session, id, reason, signal) {
      sessionKey(session)
      if (reason !== undefined && (typeof reason !== 'string' || reason.length > 200)) throw new MoyuError('invalid-input', '推荐理由最多 200 字。')
      const clip = await detail(id, signal)
      media.remember([clip])
      return pushes.publish(session, publicClip(clip), reason)
    },
    async recordWatch(session, view, id, signal) {
      sessionKey(session); viewKey(view)
      return history.record(session, view, await detail(id, signal), 'watch')
    },
    async prepare(session, view, id, signal) {
      sessionKey(session); viewKey(view)
      const observed = await inspect(id, 3, signal)
      signal.throwIfAborted()
      try {
        await history.record(session, view, observed.video, 'inspect')
        return { ...observed, canSaveReview: true }
      } catch (error) {
        signal.throwIfAborted()
        if (error instanceof MoyuError) throw error
        observed.issues.push({ part: 'history', code: 'history-unavailable', message: '本地观看记录暂时无法保存。' })
        return { ...observed, canSaveReview: false }
      }
    },
    async dispose() { pushes.dispose(); clips.clear(); await history.dispose() },
  }
}
