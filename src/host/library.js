import { getFeed, searchTerm, searchVideos, videoDetail, validAwemeId } from './douyin.js'
import { captureFrames } from './frames.js'
import { WatchHistory, sessionKey, viewKey } from './history.js'
import { SidebarPush } from './sidebar.js'
import { MoyuError } from './errors.js'
import { SharedReads } from './reads.js'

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

export function createLibrary({ withPage, comments: readComments, cli, media, dir, history = new WatchHistory(dir), pushes = new SidebarPush(),
  readers = { getFeed, searchVideos, videoDetail, captureFrames } }) {
  const clips = new Map()
  const refreshes = new SharedReads()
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
  async function mediaAddress(id, signal, refresh = false) {
    idOf(id)
    if (typeof refresh !== 'boolean') throw new MoyuError('invalid-input', '刷新选项无效。')
    const known = clips.get(id)
    if (!known) throw new MoyuError('media-unavailable', '请重新打开列表中的视频。')
    if (!refresh && known.clip.videoUrl) {
      try { return await media.address(id) }
      catch (error) { if (error.code !== 'media-unavailable') throw error }
    }
    return refreshes.read(id, signal, async active => {
      const full = await withPage(active, (page, controller) => readers.videoDetail(page, id, controller), { activeInHeadless: true })
      active.throwIfAborted()
      if (full?.awemeId !== id || !full.videoUrl) throw new MoyuError('media-unavailable', '官网未提供这条视频的可用播放地址。')
      if (clips.get(id) === known || !clips.get(id)?.clip.videoUrl) {
        remember([{ ...known.clip, ...full, title: full.title || known.clip.title, desc: full.desc || known.clip.desc,
          author: full.author?.nickname ? full.author : known.clip.author, coverUrl: full.coverUrl || known.clip.coverUrl }])
      }
      return media.address(id)
    })
  }
  async function inspect(id, frameCount, signal, positionMs) {
    const count = limitOf(frameCount, 3, 3, 0)
    if (positionMs !== undefined && (!Number.isSafeInteger(positionMs) || positionMs < 0 || positionMs > 86400000)) {
      throw new MoyuError('invalid-input', '片段位置必须是 0 到 86400000 之间的毫秒数。')
    }
    const clip = await detail(id, signal)
    const issues = []
    async function optional(part, read, fallback) {
      try { return await read() } catch (error) {
        signal.throwIfAborted()
        if (error.code === 'verification-required') throw error
        issues.push(issue(part, error))
        return fallback
      }
    }
    const [comments, frames, transcript] = await Promise.all([
      optional('comments', async () => {
        const response = await readComments(id, 32, signal)
        return response.items.slice(0, 8).map(c => ({ ...c, text: c.text.slice(0, 400) }))
      }, []),
      optional('frames', async () => {
        if (!count) return []
        await mediaAddress(id, signal)
        const frameUrl = await media.framePage(id)
        const rows = await withPage(signal, (p, s) => readers.captureFrames(p, frameUrl, count, s, positionMs), { decodeVideo: true })
        if (rows.length < count) issues.push({ part: 'frames', code: 'partial', message: '仅取得部分采样画面。' })
        return rows
      }, []),
      positionMs === undefined ? null : optional('text', () => cli.videoText(id, signal), null),
    ])
    return { video: publicClip(clip), comments, frames, issues, ...(positionMs === undefined ? {} : { positionMs }),
      ...(transcript ? { transcript } : {}) }
  }
  return {
    history, pushes, inspect, mediaAddress,
    officialVideo(id) {
      if (!clips.has(idOf(id))) throw new MoyuError('video-unavailable', '请先在推荐中选择要观看的视频。')
      return 'https://www.douyin.com/video/' + id
    },
    async feed(limit, signal) {
      const n = limitOf(limit, 30)
      const result = await withPage(signal, (p, s) => readers.getFeed(p, n, s), { activeInHeadless: true })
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
    async catalog(options, signal) {
      let result
      try { result = await cli.catalog(options, signal) }
      catch (error) {
        signal.throwIfAborted()
        if (options.source !== 'search' || options.cursor != null || options.sort || options.days ||
            ['invalid-input', 'verification-required'].includes(error.code)) throw error
        const matches = await this.search(options.keyword, options.limit, signal)
        return { ...matches, source: 'website' }
      }
      signal.throwIfAborted()
      for (const item of result.items) {
        const known = clips.get(item.awemeId)
        if (known?.clip.videoUrl && !item.videoUrl) continue
        remember([item])
      }
      return { ...result, source: 'cli', items: result.items.map(publicClip) }
    },
    async push(session, id, reason, signal) {
      sessionKey(session)
      if (reason !== undefined && (typeof reason !== 'string' || reason.length > 200)) throw new MoyuError('invalid-input', '推荐理由最多 200 字。')
      const clip = await detail(id, signal)
      media.remember([clip])
      return pushes.publish(session, publicClip(clip), reason)
    },
    async resume(session, view, signal) {
      const { awemeId, positionMs } = await history.resume(session, view)
      return { ...publicClip(await detail(awemeId, signal)), positionMs }
    },
    async recordWatch(session, view, id, signal, positionMs, revision) {
      sessionKey(session); viewKey(view)
      const clip = clips.get(idOf(id))?.clip ?? await detail(id, signal)
      return history.record(session, view, clip, 'watch', positionMs, revision)
    },
    async prepare(session, view, id, signal, positionMs) {
      sessionKey(session); viewKey(view)
      const observed = await inspect(id, 3, signal, positionMs)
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
    async dispose() { refreshes.clear(); pushes.dispose(); clips.clear(); await history.dispose() },
  }
}
