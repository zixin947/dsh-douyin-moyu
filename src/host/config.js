import z from '@deepseek-ai/schemastery'
import { isAbsolute } from 'node:path'
import { MoyuError } from './errors.js'

// DSH projects volatile leaves into its editable settings namespace. dataDir is
// fixed for a mount because the browser and the history database share it.
const pathPattern = process.platform === 'win32'
  ? /^(?:[A-Za-z]:[\\/][^\x00-\x1f]*|\\\\[^\\/]+\\[^\x00-\x1f]+)?$/
  : /^(?:\/[^\x00-\x1f]*)?$/
const path = () => z.string().pattern(pathPattern).default('')
export const Config = z.object({
  executablePath: path().volatile().description('Chrome 或 Edge 可执行文件的绝对路径。留空自动查找。'),
  dataDir: path().description('插件私有数据目录。更改后需重新加载插件。'),
  directDouyin: z.boolean().default(false).volatile().description('macOS 上仅让本插件直连抖音。使用默认网卡分配的 DNS 和本机出口。'),
  companionDefault: z.boolean().default(true).volatile().description('新打开的播放器默认跟随当前会话。'),
  allowInteractions: z.boolean().default(false).volatile().description('允许申请真实账号互动。每次操作仍需单独批准。'),
  allowPublishing: z.boolean().default(false).volatile().description('允许在侧栏确认并上传、投稿自己的视频。'),
})

function read(value, fallback) {
  const resolved = typeof value?.get === 'function' ? value.get() : value
  return resolved === undefined ? fallback : resolved
}

export function runtimeConfig(input) {
  function flag(key, fallback) {
    const value = read(input[key], fallback)
    if (typeof value !== 'boolean') throw new MoyuError('invalid-config', key + ' 需要使用布尔值。')
    return value
  }
  function directory(key) {
    const value = read(input[key], '')
    if (typeof value !== 'string' || !pathPattern.test(value) || (value && !isAbsolute(value))) {
      throw new MoyuError('invalid-config', key + ' 需要使用绝对路径。')
    }
    return value
  }
  const config = {
    dataDir: directory('dataDir'),
    get executablePath() { return directory('executablePath') },
    get directDouyin() { return flag('directDouyin', false) },
    get companionDefault() { return flag('companionDefault', true) },
    get allowInteractions() { return flag('allowInteractions', false) },
    get allowPublishing() { return flag('allowPublishing', false) },
  }
  // Validate direct, non-Cordis callers at construction as well.
  for (const key of Object.keys(config)) void config[key]
  return config
}
