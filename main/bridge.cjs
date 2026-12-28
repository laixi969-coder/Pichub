'use strict'

const http = require('node:http')
const { timingSafeEqual, createHash } = require('node:crypto')
const sharp = require('./image-engine.cjs')

const IMAGE_LIMIT = 12 * 1024 * 1024
const BODY_LIMIT = 4 * Math.ceil(IMAGE_LIMIT / 3) + 64 * 1024
const formats = new Map([
  ['jpeg', 'jpg'],
  ['png', 'png'],
  ['webp', 'webp'],
  ['gif', 'gif'],
  ['avif', 'avif']
])

class InputError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

function checkString(value, max, fallback = '') {
  if (value == null) return fallback
  if (typeof value !== 'string' || value.length > max || /\0/.test(value))
    throw new InputError('采集字段类型或长度有误')
  return value.trim()
}

function itemPage(items, query) {
  const allowed = new Set(['page', 'limit', 'q', 'tag', 'folder'])
  for (const key of query.keys()) {
    if (!allowed.delete(key)) throw new InputError('不支持的参数或重复查询条件')
  }
  function whole(key, fallback, max) {
    const raw = query.get(key)
    if (raw == null) return fallback
    if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) throw new InputError('分页参数无效')
    return Number(raw)
  }
  const page = whole('page', 1, 1000000)
  const limit = whole('limit', 30, 100)
  const normal = (s) => (s || '').normalize('NFKC').toLowerCase()
  const q = normal(checkString(query.get('q'), 256))
  const tag = normal(checkString(query.get('tag'), 80))
  const folder = checkString(query.get('folder'), 128)
  const matches = items.filter((item) => {
    if (item.trashed || (folder && !item.folders?.includes(folder))) return false
    if (tag && !item.tags?.some((label) => normal(label) === tag)) return false
    return !q || [item.name, item.ext, ...(item.tags || [])].some((s) => normal(s).includes(q))
  })
  matches.sort((a, b) => b.added - a.added || a.id.localeCompare(b.id))
  const start = (page - 1) * limit
  return {
    page,
    limit,
    total: matches.length,
    items: matches
      .slice(start, start + limit)
      .map(({ id, name, ext, size, width, height, duration, rating, tags, folders }) => ({
        id,
        name,
        ext,
        size,
        width,
        height,
        duration,
        rating,
        tags,
        folders
      }))
  }
}

async function bodyJSON(req) {
  if (!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type'] || '')) {
    throw new InputError('仅接收 JSON 数据', 415)
  }
  if (Number(req.headers['content-length']) > BODY_LIMIT) throw new InputError('图片超过 12 MB', 413)
  const parts = []
  let size = 0
  for await (const part of req) {
    size += part.length
    if (size > BODY_LIMIT) throw new InputError('图片超过 12 MB', 413)
    parts.push(part)
  }
  try {
    const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  throw new InputError('JSON 数据有误')
}

// Receive explicit bytes only. Never visit a supplied URL or read a caller's local path.
async function parseCapture(body) {
  const { bookmark = false, tags = [], dataUrl } = body
  if (typeof bookmark !== 'boolean' || !Array.isArray(tags) || tags.length > 64)
    throw new InputError('无效的书签或标签')
  let page
  const url = checkString(body.url, 8192)
  try {
    page = new URL(url)
  } catch {}
  if (
    !page ||
    !['https:', 'http:'].includes(page.protocol) ||
    page.username ||
    page.password ||
    /[\r\n]/.test(url)
  )
    throw new InputError('需要有效的 HTTP(S) 来源网址')
  let bytes, ext
  if (bookmark) {
    if (dataUrl) throw new InputError('书签不能包含图片内容')
    ext = 'url'
    bytes = Buffer.from('[InternetShortcut]\r\nURL=' + page.href + '\r\n')
  } else {
    const header = typeof dataUrl === 'string' && /^data:image\/(jpeg|png|gif|webp|avif);base64,/.exec(dataUrl)
    if (!header) throw new InputError('只接受 JPEG、PNG、GIF、WebP 或 AVIF 图片', 415)
    const b64 = dataUrl.slice(header[0].length)
    if (!b64 || b64.length % 4 || /[^A-Za-z0-9+/=]/.test(b64)) throw new InputError('图片内容有误')
    bytes = Buffer.from(b64, 'base64')
    if (bytes.length > IMAGE_LIMIT) throw new InputError('图片超过 12 MB', 413)
    if (bytes.toString('base64') !== b64) throw new InputError('图片 Base64 格式有误')
    const image = sharp(bytes, { limitInputPixels: 60_000_000, pages: 1 })
    const meta = await image.metadata().catch(() => null)
    const kind = meta?.format === 'heif' && meta.compression === 'av1' ? 'avif' : meta?.format
    if (kind !== header[1] || !meta.width || !meta.height || meta.width * meta.height > 60_000_000) {
      throw new InputError('图片格式与内容不符或尺寸过大', 415)
    }
    // Metadata can be intact even when the downloaded pixel stream was truncated.
    try {
      await image.resize(1, 1).raw().toBuffer()
    } catch {
      throw new InputError('无法解码图片，请重新下载或改用截图', 415)
    }
    ext = formats.get(kind)
  }
  let stem = checkString(body.name, 512)
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.(jpe?g|png|gif|webp|avif|url)$/i, '')
    .replace(/^[. ]+|[. ]+$/g, '')
  stem = Array.from(stem || page.hostname)
    .slice(0, 60)
    .join('')
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(stem)) stem = '_' + stem
  return {
    name: stem + '.' + ext,
    bytes,
    url: page.href,
    bookmark,
    note: checkString(body.note, 4000),
    folderId: checkString(body.folderId, 128) || undefined,
    tags: [...new Set(tags.map((x) => checkString(x, 80)).filter(Boolean))]
  }
}

function folderPath(folders, id) {
  const parts = [],
    seen = new Set()
  while (id) {
    const f = folders.get(id)
    if (!f || seen.has(id)) return null
    seen.add(id)
    parts.push(f.name)
    id = f.parentId
  }
  return parts.reverse().join(' / ')
}

// One popup action may be retried after a lost response. Never cache image bytes or errors.
function captureReceipts() {
  const cache = new Map()
  return async (library, id, capture, write) => {
    if (!id) return write()
    const now = Date.now()
    for (const [key, receipt] of cache) if (receipt.expires <= now) cache.delete(key)
    const key = JSON.stringify([library, id])
    const { bytes, ...fields } = capture
    const fingerprint = createHash('sha256').update(JSON.stringify(fields)).update(bytes).digest('hex')
    const known = cache.get(key)
    if (known) {
      if (known.fingerprint !== fingerprint) throw new InputError('重试内容已改变，请重新选择后收藏', 422)
      return known.result
    }
    const receipt = { fingerprint, expires: Infinity, result: Promise.resolve().then(write) }
    cache.set(key, receipt)
    try {
      const result = await receipt.result
      if (!result.id) cache.delete(key)
      else receipt.expires = Date.now() + 5 * 60_000
      if (cache.size > 512) {
        for (const [oldKey, old] of cache)
          if (old.expires !== Infinity) {
            cache.delete(oldKey)
            break
          }
      }
      return result
    } catch (error) {
      cache.delete(key)
      throw error
    }
  }
}

async function startBridge({ port = 47831, token, state, save }) {
  if (typeof token !== 'string' || !/^[\w-]{32,256}$/.test(token)) throw new Error('配对码无效')
  const secret = Buffer.from('Bearer ' + token)
  let running = true
  let pending = 0
  const submit = captureReceipts()
  const server = http.createServer(
    { requestTimeout: 25000, headersTimeout: 8000, keepAliveTimeout: 3000 },
    async (req, res) => {
      const reply = (status, data) => {
        res.writeHead(status, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          Connection: 'close'
        })
        res.end(JSON.stringify(data))
      }
      const deny = (status, message) => reply(status, { error: message })
      const origin = req.headers.origin
      if (
        !running ||
        req.headers.host !== '127.0.0.1:' + server.address().port ||
        (origin && !/^(?:chrome|moz)-extension:\/\/[a-z0-9-]+$/i.test(origin))
      ) {
        return deny(403, '该来源无权采集')
      }
      const presented = Buffer.from(req.headers.authorization || '')
      if (presented.length !== secret.length || !timingSafeEqual(presented, secret))
        return deny(401, '配对码无效，请重新配对')
      if (pending >= 4) return deny(429, '采集队列繁忙，请稍后再试')
      pending++
      try {
        if (req.method === 'GET' && req.url === '/v1/library') {
          const current = await state()
          return reply(200, {
            name: current.name,
            libraryId: current.libraryId,
            folders: current.folders.map(({ id, name, parentId }) => ({ id, name, parentId }))
          })
        }
        if (req.method === 'GET' && req.url.split('?')[0] === '/v1/items') {
          const query = new URL(req.url, 'http://127.0.0.1').searchParams
          return reply(200, itemPage((await state('items')).items, query))
        }
        if (req.method !== 'POST' || req.url !== '/v1/capture') return deny(404, '未知采集接口')
        const request = await bodyJSON(req)
        const capture = await parseCapture(request)
        const expected = checkString(request.libraryId, 128)
        const current = await state()
        if (expected && current.libraryId !== expected) return deny(409, '已切换资源库，请重新打开采集面板')
        const snapshot = new Map(current.folders.map((f) => [f.id, f]))
        const location =
          request.folderPath == null
            ? folderPath(snapshot, capture.folderId)
            : checkString(request.folderPath, 16384)
        const sameFolder = (folders) =>
          !capture.folderId || (location !== null && folderPath(folders, capture.folderId) === location)
        if (!sameFolder(snapshot)) return deny(409, '目标分类已变化，请刷新扩展')
        const active = () => running && !res.destroyed && !res.writableEnded
        if (!active()) return deny(503, '采集服务已关闭')
        const captureId = checkString(request.captureId, 128)
        const saved = await submit(current.libraryId, captureId, capture, () =>
          save(capture, current.libraryId, active, sameFolder)
        )
        if (saved.closed) return deny(503, '采集已停止，请重新打开采集面板')
        if (saved.changed) return deny(409, '库或分类已变化，请重新打开采集面板')
        if (saved.skipped) return reply(200, { skipped: true })
        if (!saved.id) return deny(500, '未能确认收藏结果，请检查当前资源库')
        return reply(201, { id: saved.id })
      } catch (error) {
        if (error instanceof InputError) return deny(error.status, error.message)
        return deny(500, '写入失败，请检查桌面端当前资源库')
      } finally {
        pending--
      }
    }
  )
  server.maxConnections = 12
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return {
    port: server.address().port,
    async close() {
      if (!running) return
      running = false
      await new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
    }
  }
}

module.exports = { startBridge }
