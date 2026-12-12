import { parseFeed, searchTerm, validAwemeId } from './douyin.js'
import { MoyuError } from './errors.js'

const sources = new Map([['likes', ['user', 'likes']], ['favorites', ['user', 'favorites']],
  ['history', ['history', 'video']], ['published', ['video', 'list']]])

const invalid = () => new MoyuError('invalid-input', '列表或分页参数无效。')
export function cursorText(value) {
  if (Number.isSafeInteger(value)) value = String(value)
  if (typeof value !== 'string' || !/^\d{1,19}$/.test(value) || BigInt(value) > 9223372036854775807n) throw invalid()
  return value
}

export function listCommand({ source, keyword, limit = 15, sort = 0, days = 0, cursor, searchId }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 30) throw invalid()
  if (source === 'search') {
    if (![0, 1, 2].includes(sort) || ![0, 1, 7, 180].includes(days)) throw invalid()
    const args = ['search', 'video', '--keyword', searchTerm(keyword), '--count', String(limit),
      '--sort-type', String(sort), '--publish-time', String(days)]
    if (cursor != null) {
      if (typeof searchId !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(searchId)) throw invalid()
      args.push('--cursor', cursorText(cursor), '--search-id', searchId)
    }
    return args
  }
  if (!sources.has(source)) throw invalid()
  const args = [...sources.get(source), '--count', String(limit)]
  // The server returns ms for likes/history and µs for favorites. Never rescale a cursor.
  if (cursor != null) args.push('--max-time', cursorText(cursor))
  return args
}

// CLI releases expose both the gateway envelope and, for multi-step commands,
// the final response under result. Only return the normalized business fields.
export function business(data) {
  const result = data?.result ?? data
  const payload = result?.data ?? result
  const codes = [result?.err_no, result?.error_code, result?.status_code, result?.code,
    payload?.error_code, payload?.status_code, payload?.BaseResp?.StatusCode, result?.extra?.error_code]
  if (!payload || typeof payload !== 'object' || codes.some(code => code != null && ![0, '0'].includes(code))) {
    throw new MoyuError('cli-rejected', '抖音开放平台未接受此次请求，请检查服务权限。')
  }
  return payload
}

function clipOf(entry) {
  if (typeof entry === 'string' || Number.isSafeInteger(entry)) entry = { video_id: entry }
  const row = entry?.VideoInfo ?? entry?.video_info ?? entry?.aweme_info ?? entry?.awemeInfo ?? entry?.item ?? entry?.Item ?? entry
  if (!row) return null
  const rawId = row.aweme_id ?? row.awemeId ?? row.item_id ?? row.itemId ?? row.VideoId ?? row.VideoID ?? row.ItemId ??
    row.AwemeId ?? row.AwemeID ?? row.video_id ?? row.id ?? entry.VideoId
  const id = Number.isSafeInteger(rawId) ? String(rawId) : rawId
  if (!validAwemeId(id) || row.is_ads || row.isAds || entry.is_ads || entry.isAds) return null
  const user = row.author ?? row.Author ?? row.AuthorInfo ?? row.user
  const stats = row.statistics ?? row.Statistics ?? row.stats ?? {}
  const video = row.video ?? {}
  const [clip] = parseFeed({ aweme_list: [{ aweme_id: id, desc: row.desc || row.Desc || row.title || row.Title || row.description,
    author: { nickname: user?.nickname ?? user?.Nickname ?? user?.NickName ?? row.author_name ?? row.AuthorName,
      uid: user?.uid ?? user?.Uid },
    statistics: { digg_count: stats.digg_count ?? stats.DiggCount ?? row.digg_count,
      comment_count: stats.comment_count ?? stats.CommentCount ?? row.comment_count,
      share_count: stats.share_count ?? stats.ShareCount ?? row.share_count },
    video: { ...video, cover: video.cover ?? row.cover_url ?? row.CoverUrl ?? row.cover,
      duration: video.duration ?? row.duration_ms ?? row.DurationMs } }] })
  return clip
}

export function parseCatalog(data, options) {
  const raw = business(data)
  const rows = [raw.video_list, raw.VideoList, raw.Videos, raw.VideoInfoList, raw.video_info_list, raw.VideoInfos,
    raw.VideoInfo, raw.aweme_list, raw.item_list, raw.ItemList, raw.Items, raw.list, raw.history_list,
    raw.ViewList, raw.LikeList, raw.CollectList, raw.VideoIds, raw.video_ids, raw.data, raw].find(Array.isArray)
  if (!rows) throw new MoyuError('cli-format', '暂时无法识别作品列表。')
  const unique = new Map()
  for (const row of rows) {
    const clip = clipOf(row)
    if (clip && !unique.has(clip.id)) unique.set(clip.id, clip)
    if (unique.size >= (options.limit ?? 15)) break
  }
  if (rows.length && !unique.size) throw new MoyuError('cli-format', '列表中没有可识别的视频编号。')
  const more = raw.has_more ?? raw.HasMore ?? raw.hasMore
  const next = raw.cursor ?? raw.Cursor ?? raw.next_cursor
  const searchId = raw.search_id ?? raw.log_pb?.impr_id ?? data?.log_pb?.impr_id ?? options.searchId
  let page
  if ([true, 1, '1'].includes(more) && next != null && String(next) !== String(options.cursor ?? '0')) {
    if (options.source !== 'search') page = { cursor: cursorText(next) }
    else if (typeof searchId === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(searchId)) page = { cursor: cursorText(next), searchId }
  }
  return { items: [...unique.values()], ...(page ? { next: page } : {}) }
}
