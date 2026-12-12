import { execFile } from 'node:child_process'
import { Resolver } from 'node:dns/promises'
import { createServer } from 'node:http'
import { BlockList, createConnection, isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { promisify } from 'node:util'
import { MoyuError } from './errors.js'
import { SharedReads } from './reads.js'

const exec = promisify(execFile)
const loopback = '127.0.0.1'
const domains = ['douyin.com', 'iesdouyin.com', 'douyinvod.com', 'douyinpic.com', 'douyinstatic.com',
  'douyincdn.com', 'byteimg.com', 'amemv.com', 'snssdk.com', 'pstatp.com', 'zjcdn.com', 'ibytedtos.com',
  'bytegoofy.com', 'bytetos.com', 'bytescm.com', 'yhgfb-cn-static.com', 'zijieapi.com',
  'mssdk.bytedance.com', 'fonts.bytedance.com']

export function allowedHost(name) {
  return typeof name === 'string' && name.length <= 253 &&
    name.split('.').every(part => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) &&
    domains.some(domain => name === domain || name.endsWith('.' + domain))
}

// Reject private, non-routable, documentation and synthetic DNS addresses
// before a socket is opened. The connection always uses the checked address.
const blocked = new BlockList()
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3']) {
  const [ip, bits] = range.split('/')
  blocked.addSubnet(ip, Number(bits))
}
const unavailable = () => new MoyuError('direct-unavailable', '当前网络无法直连抖音。请检查网卡或在插件设置中关闭直连。')

async function read(command, args, signal) {
  const { stdout } = await exec(command, args, { signal, timeout: 2000, maxBuffer: 8192 })
  return stdout.trim()
}

// Read the Mac's existing default interface and its DHCP resolvers. Neither
// the system resolver nor the routing table is changed.
async function macNetwork(signal) {
  const route = await read('/sbin/route', ['-n', 'get', 'default'], signal)
  const iface = /^\s*interface:\s*(en\d+)\s*$/m.exec(route)?.[1]
  const localAddress = networkInterfaces()[iface]?.find(row => row.family === 'IPv4' && !row.internal)?.address
  if (!iface || !localAddress) throw unavailable()
  const servers = (await read('/usr/sbin/ipconfig', ['getoption', iface, 'domain_name_server'], signal))
    .split(/\s+/).filter(isIPv4)
  if (!servers.length) throw unavailable()
  return { localAddress, servers }
}

async function resolveHost(host, link, signal) {
  const resolver = new Resolver({ timeout: 1800, tries: 2 })
  resolver.setServers(link.servers)
  resolver.setLocalAddress(link.localAddress)
  const cancel = () => resolver.cancel()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await resolver.resolve4(host, { ttl: true })
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

// Only the plugin's dedicated browser and CLI need a local CONNECT endpoint.
// HTTPS (including certificate validation) stays end-to-end at the client.
// Node media and readiness checks use the same per-socket options directly.
export class DouyinDirect {
  #link = new SharedReads(10_000, 1)
  #queries = new SharedReads()
  #cache = new Map()
  #server
  #opening
  #sockets = new Set()
  #lifetime = new AbortController()

  constructor(config, { platform = process.platform, discover = macNetwork, resolve = resolveHost, dial = createConnection } = {}) {
    this.config = config
    this.platform = platform
    this.discover = discover
    this.resolve = resolve
    this.dial = dial
  }

  get enabled() { return this.platform === 'darwin' && this.config.directDouyin === true }

  async options(host, signal) {
    if (!this.enabled) return {}
    if (!allowedHost(host)) throw unavailable()
    const active = AbortSignal.any([this.#lifetime.signal, signal])
    try {
      const link = await this.#link.read('default', active, this.discover)
      const key = [link.localAddress, ...link.servers, host].join('|')
      let answer = this.#cache.get(key)
      if (!answer || answer.until <= Date.now()) {
        answer = await this.#queries.read(key, active, async current => {
          const records = await this.resolve(host, link, current)
          current.throwIfAborted()
          const valid = records.filter(r => isIPv4(r.address) && !blocked.check(r.address))
          if (!valid.length) throw unavailable()
          const ttl = Math.min(60, ...valid.map(r => r.ttl || 0))
          const entry = { valid, offset: 0, until: Date.now() + ttl * 1000 }
          this.#cache.delete(key)
          if (this.#cache.size >= 128) this.#cache.delete(this.#cache.keys().next().value)
          this.#cache.set(key, entry)
          return entry
        })
      }
      active.throwIfAborted()
      if (!this.enabled) throw unavailable()
      const { address } = answer.valid[answer.offset++ % answer.valid.length]
      return { localAddress: link.localAddress, family: 4, autoSelectFamily: false,
        lookup: (_name, _options, callback) => callback(null, address, 4) }
    } catch {
      active.throwIfAborted()
      throw unavailable()
    }
  }

  async #tunnel(request, client, head) {
    const match = /^([a-z0-9.-]+):443$/i.exec(request.url)
    const host = match?.[1].toLowerCase()
    if (!this.enabled || !allowedHost(host) || request.headers.host?.toLowerCase() !== host + ':443' ||
        request.headers.origin || request.headers['content-length'] || request.headers['transfer-encoding']) {
      return client.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    }
    const controller = new AbortController()
    const timer = setTimeout(() => client.destroy(), 10_000)
    let upstream
    client.once('close', () => {
      clearTimeout(timer)
      controller.abort()
      upstream?.destroy()
    })
    try {
      const options = await this.options(host, controller.signal)
      if (client.destroyed || !this.enabled || !options.localAddress) return client.destroy()
      upstream = this.dial({ ...options, host, port: 443 })
      upstream.on('error', () => client.destroy())
      upstream.on('close', () => client.end())
      upstream.once('connect', () => {
        clearTimeout(timer)
        client.setTimeout(90_000, () => client.destroy())
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) upstream.write(head)
        upstream.pipe(client)
        client.pipe(upstream)
      })
    } catch {
      if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
    }
  }

  async endpoint() {
    if (!this.enabled) return null
    this.#lifetime.signal.throwIfAborted()
    if (!this.#opening) {
      const server = createServer({ maxHeaderSize: 8192, headersTimeout: 8000 }, (_, res) => {
        res.writeHead(403, { connection: 'close' }).end()
      })
      this.#server = server
      server.maxConnections = 96
      server.on('connection', client => {
        this.#sockets.add(client)
        client.on('error', () => client.destroy())
        client.once('close', () => this.#sockets.delete(client))
      })
      server.on('connect', (request, client, head) => {
        void this.#tunnel(request, client, head).catch(() => client.destroy())
      })
      this.#opening = new Promise((resolve, reject) => {
        server.once('error', () => { this.#opening = undefined; reject(unavailable()) })
        server.listen(0, loopback, () => resolve('http://' + loopback + ':' + server.address().port))
      })
    }
    const address = await this.#opening
    this.#lifetime.signal.throwIfAborted()
    return address
  }

  async dispose() {
    this.#lifetime.abort()
    this.#link.clear()
    this.#queries.clear()
    this.#cache.clear()
    await this.#opening?.catch(() => {})
    for (const socket of this.#sockets) socket.destroy()
    if (this.#server?.listening) await new Promise(resolve => this.#server.close(resolve))
  }
}
