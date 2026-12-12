import { MoyuError } from './errors.js'
import { pollPage } from './page-data.js'

// Serialized into our fixed loopback video document. Only decoded video pixels
// are drawn; surrounding page, browser UI and account information are excluded.
async function sample(seconds) {
  const video = document.querySelector('video')
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return null
  const target = Math.max(0, Math.min(seconds, video.duration - 0.04))
  if (Math.abs(video.currentTime - target) > 0.015 || video.readyState < 2) {
    const ready = await new Promise(resolve => {
      const finish = result => {
        clearTimeout(timer)
        video.removeEventListener('seeked', seeked)
        video.removeEventListener('error', failed)
        resolve(result)
      }
      const seeked = () => finish(video.readyState >= 2)
      const failed = () => finish(false)
      const timer = setTimeout(failed, 3000)
      video.addEventListener('seeked', seeked)
      video.addEventListener('error', failed)
      video.currentTime = target
    })
    if (!ready) return null
  }
  const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
  const url = canvas.toDataURL('image/jpeg', 0.72)
  return { data: url.slice('data:image/jpeg;base64,'.length), timeMs: Math.round(video.currentTime * 1000) }
}

export function frameTimes(duration, count, positionMs) {
  const end = Math.max(0, duration - 0.04)
  if (positionMs == null) return Array.from({ length: count }, (_, i) => duration * (i + 0.5) / count)
  const center = Math.min(end, positionMs / 1000)
  const gap = Math.min(1.5, end / Math.max(1, count - 1))
  const times = [center]
  for (const offset of [-gap, gap, -2 * gap, 2 * gap, -end, end]) {
    if (times.length >= count) break
    const time = Math.min(end, Math.max(0, center + offset))
    if (times.every(value => Math.abs(time - value) >= 0.04)) times.push(time)
  }
  return times.sort((a, b) => a - b)
}

export async function captureFrames(page, frameUrl, count, signal, positionMs) {
  await page.navigate(frameUrl, signal)
  const ready = await pollPage(page, `(() => {
    if (location.href !== ${JSON.stringify(frameUrl)}) return false
    const v = document.querySelector('video')
    if (v?.error) return { error: v.error.code }
    return v?.readyState >= 2 && v.videoWidth > 0 && Number.isFinite(v.duration) && v.duration > 0 && { duration: v.duration }
  })()`, signal, 10000)
  if (!ready) throw new MoyuError('frame-timeout', '抽帧等待媒体加载超时。')
  if (ready.error === 2 || ready.error === 4) throw new MoyuError('media-unavailable', '抽帧时媒体源不可用。')
  if (ready.error) throw new MoyuError('frame-decode', '浏览器无法解码这条视频。')
  const frames = []
  for (const time of frameTimes(ready.duration, count, positionMs)) {
    let row
    try { row = await page.evaluate('(' + sample.toString() + ')(' + time + ')', signal) }
    catch (error) {
      signal.throwIfAborted()
      if (!['page-error', 'timeout'].includes(error.code)) throw error
      continue
    }
    if (!row || !Number.isSafeInteger(row.timeMs) || !row.data || row.data.length > 180_000 ||
        frames.some(frame => frame.timeMs === row.timeMs)) continue
    const bytes = Buffer.from(row.data, 'base64')
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) continue
    frames.push({ timeMs: row.timeMs, mediaType: 'image/jpeg', data: row.data })
  }
  if (!frames.length) throw new MoyuError('frame-unavailable', '视频定位或抽帧失败。')
  return frames
}
