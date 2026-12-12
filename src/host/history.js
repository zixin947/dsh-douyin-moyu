import { constants } from 'node:fs'
import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { MoyuError } from './errors.js'
import { validAwemeId } from './douyin.js'

export function sessionKey(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 192 || /[\x00-\x1f\x7f]/.test(value)) {
    throw new MoyuError('invalid-input', '需要当前 DSH 会话标识。')
  }
  return value
}

export function viewKey(value) {
  if (typeof value !== 'string' || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) {
    throw new MoyuError('invalid-input', '观看记录标识无效。')
  }
  return value
}

export function localDay(ms = Date.now()) {
  const d = new Date(ms)
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
}

function dayRange(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new MoyuError('invalid-input', '日期需要使用 YYYY-MM-DD。')
  const start = new Date(day + 'T00:00:00')
  if (localDay(start.getTime()) !== day) throw new MoyuError('invalid-input', '日期无效。')
  const end = new Date(start)
  end.setDate(end.getDate() + 1)
  return [start.getTime(), end.getTime()]
}

export class WatchHistory {
  #opening
  #closed = false
  #shutdown

  constructor(dir, now = Date.now) { this.dir = dir; this.now = now }

  async #database() {
    if (this.#closed) throw new MoyuError('disposed', '观看历史已关闭。')
    if (!this.#opening) this.#opening = this.#open().catch(error => { this.#opening = undefined; throw error })
    return this.#opening
  }

  async #open() {
    const { DatabaseSync } = await import('node:sqlite')
    await mkdir(this.dir, { recursive: true, mode: 0o700 })
    const path = join(this.dir, 'watch-history.sqlite')
    const file = await open(path, constants.O_CREAT | constants.O_RDWR | (constants.O_NOFOLLOW || 0), 0o600)
    await file.close()
    const db = new DatabaseSync(path)
    try {
      db.exec(`PRAGMA busy_timeout=2500;
        CREATE TABLE IF NOT EXISTS views (
          session TEXT NOT NULL, viewId TEXT NOT NULL, awemeId TEXT NOT NULL,
          title TEXT NOT NULL, author TEXT NOT NULL, watchedAt INTEGER, inspectedAt INTEGER, review TEXT,
          PRIMARY KEY (session, viewId)
        );
        CREATE INDEX IF NOT EXISTS views_session_time ON views(session, COALESCE(watchedAt, inspectedAt));`)
      db.exec('BEGIN IMMEDIATE')
      const columns = db.prepare('PRAGMA table_info(views)').all().map(row => row.name)
      if (!columns.includes('positionMs')) db.exec('ALTER TABLE views ADD COLUMN positionMs INTEGER NOT NULL DEFAULT 0')
      if (!columns.includes('revision')) db.exec('ALTER TABLE views ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
      db.exec('COMMIT')
      return db
    } catch (error) { db.close(); throw error }
  }

  async record(session, view, clip, event, positionMs = 0, revision = 0) {
    sessionKey(session); viewKey(view)
    if (!validAwemeId(clip?.awemeId) || !['watch', 'inspect'].includes(event)) throw new MoyuError('invalid-input', '观看记录无效。')
    if (!Number.isSafeInteger(positionMs) || positionMs < 0 || positionMs > 86400000 ||
        !Number.isSafeInteger(revision) || revision < 0) throw new MoyuError('invalid-input', '播放进度无效。')
    const db = await this.#database()
    const now = this.now()
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = db.prepare(`INSERT INTO views(session, viewId, awemeId, title, author, watchedAt, inspectedAt, positionMs, revision)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session,viewId) DO UPDATE SET
        positionMs=CASE WHEN excluded.revision > views.revision THEN excluded.positionMs ELSE views.positionMs END,
        revision=MAX(views.revision,excluded.revision),
        watchedAt=COALESCE(views.watchedAt, excluded.watchedAt), inspectedAt=COALESCE(views.inspectedAt, excluded.inspectedAt)
        WHERE views.awemeId=excluded.awemeId`).run(session, view, clip.awemeId,
        String(clip.title || clip.desc || '').slice(0, 500), String(clip.author?.nickname || '').slice(0, 128),
        event === 'watch' ? now : null, event === 'inspect' ? now : null, positionMs, revision)
      if (!result.changes) throw new MoyuError('view-conflict', '观看记录已绑定其他视频。')
      db.exec('DELETE FROM views WHERE rowid IN (SELECT rowid FROM views ORDER BY rowid DESC LIMIT -1 OFFSET 2000)')
      db.exec('COMMIT')
      return { viewId: view }
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }

  async review(session, view, id, text) {
    sessionKey(session); viewKey(view)
    if (!validAwemeId(id) || typeof text !== 'string' || !text.trim() || text.length > 600) {
      throw new MoyuError('invalid-input', '点评需绑定视频，并提供 1 到 600 字的摘要。')
    }
    const db = await this.#database()
    const result = db.prepare('UPDATE views SET review=? WHERE session=? AND viewId=? AND awemeId=? AND inspectedAt IS NOT NULL')
      .run(text.trim(), session, view, id)
    if (!result.changes) throw new MoyuError('view-not-found', '当前会话没有对应的点评请求。')
    return { saved: true, viewId: view }
  }

  async query(session, day, limit = 20, offset = 0) {
    sessionKey(session)
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new MoyuError('invalid-input', '历史条数必须为 1 到 50。')
    if (!Number.isInteger(offset) || offset < 0 || offset > 2000) throw new MoyuError('invalid-input', '历史分页位置无效。')
    const range = day === undefined ? [] : dayRange(day)
    const where = ' WHERE session=?' + (range.length ? ' AND COALESCE(watchedAt,inspectedAt)>=? AND COALESCE(watchedAt,inspectedAt)<?' : '')
    const db = await this.#database()
    const totals = db.prepare('SELECT COUNT(watchedAt) AS watches, COUNT(DISTINCT CASE WHEN watchedAt IS NOT NULL THEN awemeId END) AS uniqueVideos, COUNT(review) AS reviews FROM views' + where)
      .get(session, ...range)
    const items = db.prepare('SELECT viewId, awemeId, title, author, watchedAt, inspectedAt, review, positionMs FROM views' + where +
      ' ORDER BY COALESCE(watchedAt,inspectedAt) DESC, rowid DESC LIMIT ? OFFSET ?').all(session, ...range, limit + 1, offset)
    return { day: day ?? null, totals: { ...totals }, items: items.slice(0, limit).map(row => ({ ...row })),
      ...(items.length > limit ? { next: { offset: offset + limit } } : {}) }
  }

  async resume(session, view) {
    sessionKey(session); viewKey(view)
    const db = await this.#database()
    const item = db.prepare('SELECT awemeId, positionMs FROM views WHERE session=? AND viewId=?').get(session, view)
    if (!item) throw new MoyuError('view-not-found', '这条观看记录已失效。')
    return { ...item }
  }

  dispose() {
    this.#closed = true
    this.#shutdown ??= Promise.resolve(this.#opening).then(db => db?.close())
    return this.#shutdown
  }
}
