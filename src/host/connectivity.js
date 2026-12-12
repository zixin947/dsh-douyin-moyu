import { connect } from 'node:tls'

// A failed first navigation can outlast a network change in the desktop app.
// Check TLS on the feed origin only, with no HTTP request, profile or credentials.
export async function checkFeedConnection(signal, dial = connect, direct) {
  const host = 'www.douyin.com'
  const options = direct && await direct.options(host, signal)
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const socket = dial({ ...options, host, port: 443, servername: host, rejectUnauthorized: true })
    let virtualAddress = false, done = false
    const abort = () => finish(false, signal.reason)
    const timer = setTimeout(() => finish(false), 4500)
    function finish(reachable, error) {
      if (done) return
      done = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      socket.destroy()
      if (error) reject(error)
      else resolve({ reachable, virtualAddress })
    }
    socket.once('connect', () => {
      // A common synthetic DNS range. Don't expose the actual address or
      // infer a specific application or proxy policy from this alone.
      virtualAddress = /^(?:::ffff:)?198\.1[89]\./i.test(socket.remoteAddress || '')
    })
    socket.once('secureConnect', () => finish(socket.authorized === true))
    socket.once('error', () => finish(false))
    socket.once('close', () => finish(false))
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
  })
}
