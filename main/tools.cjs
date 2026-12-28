'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads')

function checkLibraryAccess(root, { write = false } = {}) {
  try {
    if (!path.isAbsolute(root)) throw Error('请选择完整的资源库路径')
    const mode = fs.constants.R_OK | (write ? fs.constants.W_OK : 0)
    for (const [name, dir] of [
      ['', true],
      ['catalog.sqlite', false],
      ['originals', true],
      ['previews', true]
    ]) {
      const target = path.join(root, name)
      const stat = fs.lstatSync(target)
      if (dir ? !stat.isDirectory() : !stat.isFile()) throw Error('路径无效：' + target)
      fs.accessSync(target, mode)
    }
    return { ok: true, root: fs.realpathSync(root) }
  } catch (e) {
    return { ok: false, root, error: e.message }
  }
}

// Hamming metric on the two 32-bit halves of the 64-bit image fingerprint.
function popcount(n) {
  n -= (n >>> 1) & 0x55555555
  n = (n & 0x33333333) + ((n >>> 2) & 0x33333333)
  return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}
function distance(a, b) {
  return popcount(a.hi ^ b.hi) + popcount(a.lo ^ b.lo)
}
function colorMatch(a, b) {
  if (!a.color || !b.color) return true
  // Solid colors often share one DCT fingerprint; compare the visible palette too.
  if (a.bits > 2 && b.bits > 2) return true
  const [r, g, bl] = a.color
  const [rr, gg, bb] = b.color
  return Math.hypot(r - rr, g - gg, bl - bb) <= 42
}
function similarGroups(items, threshold) {
  const radius = Math.floor((64 * (100 - threshold)) / 100)
  // A BK tree of group leaders. Every result must match its own leader; no
  // transitive chain of weakly similar pictures can join two unrelated groups.
  const groups = []
  let root
  for (const [id, phash, rgb] of items) {
    if (!/^[a-f0-9]{16}$/i.test(phash)) continue
    const hi = parseInt(phash.slice(0, 8), 16),
      lo = parseInt(phash.slice(8), 16)
    const color = /^#[0-9a-f]{6}$/i.test(rgb)
      ? rgb
          .slice(1)
          .match(/../g)
          .map((s) => parseInt(s, 16))
      : null
    const query = { hi, lo, color, bits: popcount(hi) + popcount(lo) }
    let best,
      limit = radius
    const stack = root ? [root] : []
    while (stack.length) {
      const node = stack.pop()
      const d = distance(query, node)
      if (d <= limit && (!best || d < limit) && colorMatch(query, node)) {
        best = node
        limit = d
        if (d === 0) break
      }
      for (const [edge, next] of node.children) if (Math.abs(edge - d) <= limit) stack.push(next)
    }
    if (best) {
      best.ids.push(id)
    } else {
      const leader = { ...query, children: new Map(), ids: [id] }
      groups.push(leader.ids)
      if (!root) root = leader
      else {
        let node = root
        for (;;) {
          const d = distance(query, node)
          const child = node.children.get(d)
          if (!child) {
            node.children.set(d, leader)
            break
          }
          node = child
        }
      }
    }
  }
  return groups.filter((g) => g.length > 1)
}
function exactGroups(items) {
  const groups = new Map()
  for (const [id, hash, size] of items) {
    if (!/^[a-f0-9]{64}$/i.test(hash) || !Number.isSafeInteger(size) || size < 0) continue
    const key = hash.toLowerCase() + ':' + size
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(id)
  }
  return [...groups.values()].filter((g) => g.length > 1)
}

// Verify current bytes, even after external edits. Only equal-size originals
// can match. Skip files that are missing or changing while the worker reads.
function verifiedRows(items, root) {
  const { createHash } = require('node:crypto')
  const dir = path.join(root, 'originals')
  if (!path.isAbsolute(root) || fs.realpathSync(dir) !== dir || !fs.lstatSync(dir).isDirectory())
    throw Error('原件目录无效，请重新打开资源库')
  const groups = new Map(),
    verified = []
  for (const [id, , , ext] of items) {
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[\p{L}\p{N}_+-]{0,32}$/u.test(ext)) continue
    const file = path.join(dir, ext ? id + '.' + ext : id)
    const st = fs.lstatSync(file, { throwIfNoEntry: false })
    if (!st?.isFile()) continue
    if (!groups.has(st.size)) groups.set(st.size, [])
    groups.get(st.size).push([id, file, st])
  }
  const buffer = Buffer.allocUnsafe(1024 * 1024)
  const same = (a, b) =>
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.ctimeMs === b.ctimeMs &&
    a.mtimeMs === b.mtimeMs
  for (const candidates of groups.values()) {
    if (candidates.length < 2) continue
    for (const [id, file, st] of candidates) {
      let fd
      try {
        fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0))
        if (!same(st, fs.fstatSync(fd))) continue
        const hash = createHash('sha256')
        let read = 0,
          n
        while ((n = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
          hash.update(buffer.subarray(0, n))
          read += n
        }
        if (read === st.size && same(st, fs.lstatSync(file))) verified.push([id, hash.digest('hex'), read])
      } catch (e) {
        if (!['ENOENT', 'ELOOP', 'EACCES'].includes(e.code)) throw e
      } finally {
        if (fd !== undefined) fs.closeSync(fd)
      }
    }
  }
  return verified
}

async function duplicateGroups(items, { similar = false, threshold = 85 } = {}, root) {
  if (!Array.isArray(items)) throw Error('缺少扫描列表')
  threshold = Number(threshold)
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) throw Error('相似度范围是 0 到 100')
  const seen = new Set(),
    rows = []
  for (const item of items) {
    if (!item?.id || item.trashed || seen.has(item.id)) continue
    seen.add(item.id)
    rows.push(similar ? [item.id, item.phash, item.colors?.[0]] : [item.id, item.hash, item.size, item.ext])
  }
  if (rows.length < 2) return []
  return new Promise((resolve, reject) => {
    const w = new Worker(__filename, {
      workerData: { task: 'pichub-duplicates', rows, similar, threshold, root }
    })
    w.once('message', resolve)
    w.once('error', reject)
    w.once('exit', () => reject(Error('重复项扫描提前结束')))
  })
}

if (!isMainThread && workerData?.task === 'pichub-duplicates') {
  const { rows, similar, threshold, root } = workerData
  parentPort.postMessage(
    similar ? similarGroups(rows, threshold) : exactGroups(root ? verifiedRows(rows, root) : rows)
  )
}
module.exports = { duplicateGroups, checkLibraryAccess }
