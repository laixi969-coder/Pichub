'use strict'
// Read-only import of a legacy directory layout. Resolve raw filenames through
// directory enumeration; display strings and IDs from JSON are never paths.
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { Transform } = require('node:stream')

const validId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
const text = (v) => (typeof v === 'string' ? v : '')
function strings(array) {
  return Array.isArray(array) ? array.filter((v) => typeof v === 'string' && v.trim()) : []
}
// Persisted v1 migration namespace. Changing these bytes would duplicate previously imported items.
const v1Namespace = Buffer.from([80, 73, 67, 72, 85, 66, 47, 69, 97, 103, 108, 101, 47])
const excluded = (record) =>
  !!(record.password || record.isLocked || record.isEncrypted || record.isDeleted || record.trashed)
function stableId(type, id) {
  if (!validId(id)) throw Error('旧版项目标识不合法')
  const h = createHash('sha256')
    .update(v1Namespace)
    .update(type + '/' + id)
    .digest('hex')
  return [h.slice(0, 8), h.slice(8, 12), '8' + h.slice(13, 16), 'a' + h.slice(17, 20), h.slice(20, 32)].join(
    '-'
  )
}
async function checkDir(dir) {
  if (!(await fsp.lstat(dir)).isDirectory() || (await fsp.realpath(dir)) !== dir)
    throw Error('不读取链接或库外目录')
}
async function input(file) {
  const expected = await fsp.lstat(file)
  if (!expected.isFile() || expected.nlink !== 1 || (await fsp.realpath(file)) !== file)
    throw Error('不读取链接或非普通文件')
  const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
  const actual = await handle.stat()
  if (expected.dev !== actual.dev || expected.ino !== actual.ino || !actual.isFile()) {
    await handle.close()
    throw Error('导入时来源发生变化')
  }
  return { handle, actual }
}
async function metadata(dir, maxMB) {
  const { handle, actual } = await input(path.join(dir, 'metadata.json'))
  try {
    if (actual.size > maxMB * 1024 * 1024) throw Error('元数据文件过大')
    const value = JSON.parse((await handle.readFile('utf8')).replace(/^\uFEFF/, ''))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('元数据无效')
    return value
  } finally {
    await handle.close()
  }
}
function comment(raw, i, width, height) {
  const result = { id: 'legacy-' + i, text: text(raw?.annotation || raw?.text || raw) }
  if (Number.isFinite(raw?.time) && raw.time >= 0) result.time = raw.time
  const x = raw?.x,
    y = raw?.y,
    w = raw?.width ?? raw?.w,
    h = raw?.height ?? raw?.h
  if ([x, y, w, h].every(Number.isFinite) && x >= 0 && y >= 0 && w > 0 && h > 0) {
    const normalized = x + w <= 1 && y + h <= 1
    if (normalized || (width >= x + w && height >= y + h)) {
      const sx = normalized ? 1 : width,
        sy = normalized ? 1 : height
      Object.assign(result, { x: x / sx, y: y / sy, w: w / sx, h: h / sy })
    }
  }
  return result
}

async function openLegacy(root) {
  await checkDir(root)
  const images = path.join(root, 'images')
  await checkDir(images)
  const data = await metadata(root, 64)
  if (!Array.isArray(data.folders)) throw Error('旧版目录结构不完整')
  const folders = [],
    known = new Set(),
    protectedIds = new Set()
  function add(list, parentId = null, depth = 0, hidden = false) {
    if (depth > 128 || !Array.isArray(list)) throw Error('旧版文件夹层级无效')
    for (const f of list) {
      const id = stableId('folder', f?.id)
      if (known.has(id)) throw Error('旧版文件夹 ID 重复')
      known.add(id)
      const locked = hidden || excluded(f)
      if (locked) protectedIds.add(id)
      else
        folders.push({
          id,
          parentId,
          name: text(f.name).trim() || '未命名',
          color: text(f.iconColor || f.color),
          autoTags: strings(f.tags)
        })
      add(f.children || [], id, depth + 1, locked)
    }
  }
  add(data.folders)
  const entries = (await fsp.readdir(images)).filter((s) => s.endsWith('.info'))
  // Each entry is staged separately so a disconnected disk or malformed record
  // cannot cause a following file to be silently attributed to its predecessor.
  async function stage(entry, dest) {
    const srcId = entry.slice(0, -5)
    const id = stableId('item', srcId)
    const dir = path.join(images, entry)
    await checkDir(dir)
    const raw = await metadata(dir, 8)
    if (raw.id !== srcId) throw Error('旧版素材 ID 与所在目录不符')
    if (excluded(raw)) return null
    const sourceFolders = raw.folders ?? []
    if (!Array.isArray(sourceFolders)) throw Error('旧版素材的文件夹关系无效')
    const relations = sourceFolders.map((x) => stableId('folder', x))
    if (relations.some((fid) => protectedIds.has(fid))) return null
    if (relations.some((fid) => !known.has(fid))) throw Error('旧版素材所属文件夹不存在')
    const name = text(raw.name).trim()
    const ext = text(raw.ext).toLowerCase()
    if (
      !name ||
      name === '.' ||
      name === '..' ||
      /[\\/\x00-\x1f]/.test(name) ||
      !/^[\p{L}\p{N}_+-]{1,32}$/u.test(ext)
    )
      throw Error('旧版素材名称或类型无效')
    const expected = (name + '.' + ext).normalize('NFC')
    const names = (await fsp.readdir(dir)).filter(
      (f) => f.toLowerCase() !== 'metadata.json' && f.normalize('NFC').toLowerCase() === expected.toLowerCase()
    )
    if (names.length !== 1) throw Error('没有找到唯一的旧版原件，未以缩略图代替')
    const { handle, actual } = await input(path.join(dir, names[0]))
    const hash = createHash('sha256')
    try {
      if (Number.isFinite(raw.size) && raw.size !== actual.size) throw Error('旧版原件大小与元数据不符')
      await pipeline(
        handle.createReadStream({ autoClose: false }),
        new Transform({
          transform(bytes, encoding, cb) {
            hash.update(bytes)
            cb(null, bytes)
          }
        }),
        fs.createWriteStream(dest, { flags: 'wx' })
      )
      const current = await handle.stat()
      if (current.mtimeMs !== actual.mtimeMs || current.size !== actual.size) throw Error('导入时来源发生变化')
    } finally {
      await handle.close()
    }
    const rating = Number(raw.star ?? raw.rating ?? 0)
    const comments = Array.isArray(raw.comments) ? raw.comments : []
    return {
      id,
      name,
      ext,
      size: actual.size,
      hash: hash.digest('hex'),
      folders: relations,
      tags: strings(raw.tags),
      url: text(raw.url),
      note: text(raw.annotation),
      rating: Number.isInteger(rating) && rating >= 0 && rating <= 5 ? rating : 0,
      pinned: raw.pinned === true,
      added: raw.modificationTime,
      modified: raw.lastModified,
      annotations: comments.map((v, i) => comment(v, i, raw.width, raw.height)).filter((a) => a.text)
    }
  }
  return { folders, entries, stage }
}
module.exports = { openLegacy }
