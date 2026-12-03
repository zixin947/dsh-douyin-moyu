// Only these deliberately written messages are returned across the Host RPC.
export class MoyuError extends Error {
  constructor(code, message, options) {
    super(message, options)
    this.code = code
    this.details = options?.details ?? {}
  }
}

export function disconnected() {
  return new MoyuError('browser-disconnected', '浏览器连接已关闭。')
}
