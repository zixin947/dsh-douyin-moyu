import { MoyuError } from './errors.js'
import { pollPage } from './page-data.js'

// Serialized into our fixed loopback video document. Only decoded video pixels
// are drawn; surrounding page, browser UI and account information are excluded.
async function sample(fraction) {
  const video = document.querySelector('video')
  if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return null
  const target = Math.max(0, Math.min(video.duration * fraction, video.duration - 0.04))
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

export async function captureFrames(page, frameUrl, count, signal) {
  await page.navigate(frameUrl, signal)
  const ready = await pollPage(page, `(() => {
    if (location.href !== ${JSON.stringify(frameUrl)}) return false
    const v = document.querySelector('video')
    if (v?.error) return 'unavailable'
    return v?.readyState >= 2 && v.videoWidth > 0 && Number.isFinite(v.duration) && v.duration > 0 ? 'ready' : false
  })()`, signal, 5000)
  if (ready !== 'ready') throw new MoyuError('media-unavailable', '视频没有可解码的画面。')
  const frames = []
  for (let i = 0; i < count; i++) {
    const row = await page.evaluate('(' + sample.toString() + ')(' + (i + 0.5) / count + ')', signal)
    if (!row || !Number.isSafeInteger(row.timeMs) || !row.data || row.data.length > 180_000 ||
        frames.some(frame => frame.timeMs === row.timeMs)) continue
    const bytes = Buffer.from(row.data, 'base64')
    if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) continue
    frames.push({ timeMs: row.timeMs, mediaType: 'image/jpeg', data: row.data })
  }
  if (!frames.length) throw new MoyuError('frame-unavailable', '视频定位或抽帧失败。')
  return frames
}
