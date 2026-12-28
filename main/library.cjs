'use strict'
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const host = require('node:os').hostname()
const { DatabaseSync } = require('node:sqlite')
const { randomUUID, createHash } = require('node:crypto')
const { writePack, readPack } = require('./library-pack.cjs')

const CATALOG = 'catalog.sqlite'
const ORIGINALS = 'originals'
const PREVIEWS = 'previews'
const CATALOG_ID = 0x50484341
const VERSION = 1
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const extension = /^[\p{L}\p{N}_+-]{0,32}$/u
const has = (o, k) => Object.hasOwn(o, k)
function str(v) {
  return typeof v === 'string' ? v : ''
}
function nameOf(v) {
  const name = str(v).normalize('NFC').trim()
  if (!name || name === '.' || name === '..' || /[\x00-\x1f]/.test(name)) throw Error('名称为空或含无效字符')
  return name
}
function list(arr) {
  if (arr == null) return []
  if (!Array.isArray(arr)) throw Error('期望列表')
  return [...new Set(arr.map((v) => str(v).normalize('NFC').trim()).filter(Boolean))]
}
function safeName(name) {
  let s = name
    .replace(/[\x00-\x1f\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/[. ]+$/, '')
  if (/^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(s)) s = '_' + s
  // Reserve space for the extension and any collision suffix on 255-byte filesystems.
  let out = ''
  for (const c of s) {
    if (Buffer.byteLength(out + c) > 140) break
    out += c
  }
  return out || '未命名'
}
const withExt = (name, ext) => (ext ? name + '.' + ext : name)
const now = () => Date.now()
const parse = (row) => row && JSON.parse(row.json)
function checkId(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('无效的素材或文件夹 ID')
  return id
}
function checkExt(ext) {
  if (typeof ext !== 'string' || !extension.test(ext)) throw Error('无效文件扩展名')
  return ext
}
function childOf(base, candidate) {
  const rel = path.relative(base, candidate)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
function directory(dir, create = false) {
  if (create) fs.mkdirSync(dir, { recursive: true })
  if (!fs.lstatSync(dir).isDirectory()) throw Error('路径不是普通目录：' + dir)
  return dir
}
function regular(file) {
  const st = fs.lstatSync(file)
  if (!st.isFile()) throw Error('非普通文件：' + file)
  return st
}
function exists(file) {
  return !!fs.lstatSync(file, { throwIfNoEntry: false })
}
// An in-place restore can replace real directories without changing their absolute paths.
function storageIdentity(root) {
  if (fs.realpathSync(root) !== root) throw Error('资源库路径已更改，请重新打开')
  return [CATALOG, ORIGINALS, PREVIEWS]
    .map((name) => {
      const stat = fs.lstatSync(path.join(root, name), { bigint: true })
      if (name === CATALOG ? !stat.isFile() : !stat.isDirectory())
        throw Error('资源库索引或目录已更改，请重新打开')
      return stat.dev + ':' + stat.ino
    })
    .join('|')
}
function isLibrary(dir) {
  return (
    exists(path.join(dir, CATALOG)) ||
    (/\.library$/i.test(dir) && exists(path.join(dir, 'images')) && exists(path.join(dir, 'metadata.json')))
  )
}
function checkDestination(dir) {
  for (let cursor = dir; ; cursor = path.dirname(cursor)) {
    if (isLibrary(cursor)) throw Error('不能导出到资源库内部')
    if (cursor === path.dirname(cursor)) break
  }
}

function unchanged(before, after) {
  return (
    before.dev === after.dev &&
    before.ino === after.ino &&
    before.size === after.size &&
    before.mtimeMs === after.mtimeMs &&
    before.ctimeMs === after.ctimeMs
  )
}
function original(root, item) {
  return path.join(root, ORIGINALS, withExt(checkId(item.id), checkExt(item.ext)))
}
function preview(root, id) {
  return path.join(root, PREVIEWS, checkId(id) + '.jpg')
}
function inspectDb(db) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2500;')
  if (
    db.prepare('PRAGMA application_id').get().application_id !== CATALOG_ID ||
    db.prepare('PRAGMA user_version').get().user_version !== VERSION
  )
    throw Error('不是支持的 PICHUB 资源库版本')
}
function openDb(root, create) {
  const dbPath = path.join(root, CATALOG)
  const fresh = !exists(dbPath)
  if (!fresh) regular(dbPath)
  if (fresh && !create) throw Error('未找到 PICHUB 资源库')
  const db = new DatabaseSync(dbPath, { readOnly: !create, allowExtension: false })
  try {
    if (fresh) {
      db.exec(
        'BEGIN IMMEDIATE; PRAGMA application_id=' +
          CATALOG_ID +
          '; PRAGMA user_version=' +
          VERSION +
          ';' +
          'CREATE TABLE entries (id TEXT PRIMARY KEY, digest TEXT NOT NULL, json TEXT NOT NULL);' +
          'CREATE INDEX by_digest ON entries(digest);' +
          'CREATE TABLE folders (id TEXT PRIMARY KEY, json TEXT NOT NULL);' +
          'CREATE TABLE config (key TEXT PRIMARY KEY, json TEXT NOT NULL);' +
          'CREATE TABLE removing (id TEXT PRIMARY KEY, ext TEXT NOT NULL);' +
          'CREATE TABLE merged (source TEXT NOT NULL, digest TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY(source,digest));'
      )
      db.prepare('INSERT INTO config VALUES (?,?)').run(
        'library',
        JSON.stringify({ id: randomUUID(), created: now() })
      )
      db.exec('COMMIT')
    }
    inspectDb(db)
    // The journal extends v1 in place. Old libraries and read-only imports still work.
    if (create)
      db.exec(
        'CREATE TABLE IF NOT EXISTS importing (id TEXT PRIMARY KEY, ext TEXT NOT NULL, host TEXT NOT NULL, pid INTEGER NOT NULL)'
      )
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

function parsedFolders(db) {
  return db.prepare('SELECT json FROM folders ORDER BY rowid').all().map(parse)
}
function parsedItems(db) {
  return db.prepare('SELECT json FROM entries ORDER BY rowid DESC').all().map(parse)
}
function annotate(a) {
  if (!Array.isArray(a)) throw Error('标注须是数组')
  return a.map((note) => {
    if (!note || typeof note !== 'object' || Array.isArray(note)) throw Error('无效标注')
    return { ...note, id: str(note.id) || randomUUID(), text: str(note.text) }
  })
}
function applyPatch(item, p, folders, restore = false) {
  const out = { ...item }
  if (has(p, 'name')) out.name = nameOf(p.name)
  for (const k of ['url', 'note']) if (has(p, k)) out[k] = str(p[k])
  for (const k of ['pinned', 'trashed', 'reviewed', 'shortlisted'])
    if (has(p, k)) {
      if (typeof p[k] !== 'boolean') throw Error('状态值无效')
      out[k] = p[k]
    }
  if (has(p, 'annotations')) out.annotations = annotate(p.annotations)
  if (has(p, 'rating')) {
    if (!Number.isInteger(p.rating) || p.rating < 0 || p.rating > 5) throw Error('评分范围为 0 至 5')
    out.rating = p.rating
  }
  const next = has(p, 'folders') ? list(p.folders) : item.folders
  const removeFolders = new Set(list(p.removeFolders))
  out.folders = list([...next, ...list(p.addFolders)]).filter((x) => !removeFolders.has(x))
  const added = []
  for (const id of out.folders) {
    const folder = folders.get(id)
    if (!folder) throw Error('目标文件夹不存在，请刷新后重试')
    if (!(restore && has(p, 'tags')) && !item.folders.includes(id)) added.push(...(folder.autoTags || []))
  }
  const removeTags = new Set(list(p.removeTags))
  const nextTags = has(p, 'tags') ? list(p.tags) : item.tags
  out.tags = list([...nextTags, ...list(p.addTags), ...added]).filter((x) => !removeTags.has(x))
  return out
}
async function digest(file) {
  const h = createHash('sha256')
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) h.update(chunk)
  return h.digest('hex')
}
const copyExclusive = (src, dst) =>
  fsp.copyFile(src, dst, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
async function removeTemp(file) {
  await fsp.unlink(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
}
function fail(errors, file, err, retryable = false) {
  const message = err.message || String(err)
  // Only paths explicitly chosen for a local import may be passed to Retry.
  const entry = { name: path.basename(file), message, error: message }
  if (retryable) entry.path = file
  errors.push(entry)
}
function csvCell(value) {
  let v = String(value ?? '')
  if (/^\s*[=+@-]/.test(v) || /^[\t\r\n]/.test(v)) v = "'" + v
  return '"' + v.replace(/"/g, '""') + '"'
}
function timeName() {
  return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
}
function chooseFree(dir, name, ext) {
  let i = 1
  for (;;) {
    const dest = path.join(dir, withExt(safeName(name) + (i === 1 ? '' : ' (' + i + ')'), ext))
    try {
      fs.lstatSync(dest)
      i++
    } catch (e) {
      if (e.code === 'ENOENT') return dest
      throw e
    }
  }
}
function pathForExport(folderId, folders) {
  const parts = []
  const seen = new Set()
  while (folderId) {
    if (seen.has(folderId) || !folders.has(folderId)) throw Error('文件夹结构无效')
    seen.add(folderId)
    const f = folders.get(folderId)
    parts.unshift(safeName(f.name))
    folderId = f.parentId
  }
  return parts
}

class Library {
  constructor(root, media) {
    this.root = fs.realpathSync(directory(path.resolve(root), true))
    this.name = path.basename(this.root).replace(/\.(pichub|library)$/i, '') || 'PICHUB'
    this.media = media
    const fresh = !exists(path.join(this.root, CATALOG))
    const originals = path.join(this.root, ORIGINALS)
    if (!fresh && !exists(originals)) throw Error('资源库缺少原件目录，请从完整备份恢复')
    if (
      fresh &&
      (exists(path.join(this.root, 'metadata.json')) ||
        [originals, path.join(this.root, PREVIEWS)].some(
          (dir) => exists(dir) && fs.readdirSync(directory(dir)).length
        ))
    ) {
      throw Error('已有文件但缺少 PICHUB 目录索引，请先检查资源库或恢复备份')
    }
    directory(originals, fresh)
    directory(path.join(this.root, PREVIEWS), true)
    this.db = openDb(this.root, true)
    try {
      this.identity = storageIdentity(this.root)
      this.catalogId = checkId(parse(this.db.prepare("SELECT json FROM config WHERE key='library'").get())?.id)
      this.lookup = this.db.prepare('SELECT json FROM entries WHERE id=?')
      this.byDigest = this.db.prepare('SELECT json FROM entries WHERE digest=? ORDER BY rowid')
      this.add = this.db.prepare('INSERT INTO entries VALUES (?,?,?)')
      this.update = this.db.prepare('UPDATE entries SET digest=?, json=? WHERE id=?')
      this.writeFolder = this.db.prepare(
        'INSERT INTO folders VALUES (?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json'
      )
      this.finishImport = this.db.prepare('DELETE FROM importing WHERE id=?')
      this.recoverImports()
      this.cleanupPurge()
    } catch (err) {
      this.close()
      throw err
    }
  }
  assertStorage() {
    if (!this.db.isOpen || storageIdentity(this.root) !== this.identity)
      throw Error('资源库索引或目录已更改，请重新打开')
  }
  close() {
    if (this.db.isOpen) this.db.close()
  }
  transaction(fn) {
    if (this.db.isTransaction) return fn()
    this.assertStorage()
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK')
      throw err
    }
  }
  get prefs() {
    return parse(this.db.prepare("SELECT json FROM config WHERE key='prefs'").get()) || {}
  }
  setPrefs(partial) {
    if (!partial || typeof partial !== 'object' || Array.isArray(partial)) throw Error('设置格式无效')
    return this.transaction(() => {
      const prefs = { ...this.prefs, ...partial }
      this.db.prepare("INSERT OR REPLACE INTO config VALUES ('prefs', ?)").run(JSON.stringify(prefs))
      return prefs
    })
  }
  state() {
    return { items: parsedItems(this.db), folders: parsedFolders(this.db), prefs: this.prefs, name: this.name }
  }
  get(id) {
    const item = parse(this.lookup.get(checkId(id)))
    if (!item || item.id !== id) throw Error('素材不存在，请刷新资源库')
    return item
  }
  file(id, thumb = false) {
    this.assertStorage()
    const item = this.get(id)
    const target = thumb ? preview(this.root, id) : original(this.root, item)
    if (exists(target)) regular(target)
    return target
  }
  folderMap() {
    return new Map(parsedFolders(this.db).map((f) => [f.id, f]))
  }
  save(item) {
    item.modified = now()
    this.update.run(item.hash, JSON.stringify(item), item.id)
  }
  patch(ids, changes) {
    const unique = list(ids)
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw Error('更改格式错误')
    return this.patchMany(unique.map((id) => [id, changes]))
  }
  patchMany(entries, { restore = false } = {}) {
    if (!Array.isArray(entries)) throw Error('批量更改格式不正确')
    return this.transaction(() => {
      const folders = this.folderMap()
      for (const [id, patch] of entries) this.save(applyPatch(this.get(id), patch, folders, restore))
      return entries.length
    })
  }
  folder(changes) {
    return this.transaction(() => {
      const folders = this.folderMap()
      const old = changes.id ? folders.get(changes.id) : null
      if (changes.id && !old) throw Error('要更新的文件夹不存在')
      const id = old?.id || randomUUID()
      const parentId = changes.parentId === undefined ? old?.parentId || null : changes.parentId || null
      const name = nameOf(changes.name ?? old?.name)
      const visited = new Set([id])
      for (let cursor = parentId; cursor; cursor = folders.get(cursor).parentId) {
        if (visited.has(cursor)) throw Error('不能将文件夹移入自身或子文件夹')
        if (!folders.has(cursor)) throw Error('找不到上级文件夹')
        visited.add(cursor)
      }
      if ([...folders.values()].some((f) => f.id !== id && f.name === name && f.parentId === parentId))
        throw Error('同级文件夹已存在')
      const f = {
        id,
        name,
        parentId,
        color: str(changes.color ?? old?.color),
        autoTags: list(changes.autoTags ?? old?.autoTags)
      }
      this.writeFolder.run(id, JSON.stringify(f))
      return f
    })
  }
  removeFolder(id, trashContents = false) {
    if (typeof trashContents !== 'boolean') throw Error('删除选项无效')
    return this.transaction(() => {
      const folders = this.folderMap()
      if (!folders.has(id)) return 0
      const removed = new Set([id])
      for (const parent of removed)
        for (const f of folders.values()) if (f.parentId === parent) removed.add(f.id)
      const remove = this.db.prepare('DELETE FROM folders WHERE id=?')
      for (const key of removed) remove.run(key)
      let affected = 0
      for (const item of parsedItems(this.db)) {
        if (!item.folders.some((key) => removed.has(key))) continue
        item.folders = item.folders.filter((key) => !removed.has(key))
        if (trashContents && !item.folders.length) item.trashed = true
        this.save(item)
        affected++
      }
      return affected
    })
  }
  // After an interrupted copy, retry only our own unpublished writes on this host.
  // A second window/process may still be building a preview, so keep live owners.
  recoverImports() {
    for (const i of this.db.prepare('SELECT * FROM importing').all()) {
      if (i.host !== host || !Number.isSafeInteger(i.pid) || i.pid < 1 || i.pid === process.pid) continue
      try {
        process.kill(i.pid, 0)
        continue
      } catch (e) {
        if (e.code !== 'ESRCH') continue
      }
      this.transaction(() => {
        if (!this.lookup.get(i.id))
          this.db.prepare('INSERT OR IGNORE INTO removing VALUES (?,?)').run(checkId(i.id), checkExt(i.ext))
        this.finishImport.run(i.id)
      })
    }
  }
  // Committing removal before unlinking means no visible item points to deleted bytes.
  // Pending rows let the next open retry interrupted or temporarily blocked unlinks.
  cleanupPurge() {
    this.assertStorage()
    const remove = this.db.prepare('DELETE FROM removing WHERE id=?')
    for (const i of this.db.prepare('SELECT id,ext FROM removing').all()) {
      if (this.lookup.get(i.id)) continue
      try {
        fs.rmSync(original(this.root, i), { force: true })
        fs.rmSync(preview(this.root, i.id), { force: true })
        remove.run(i.id)
      } catch (err) {
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw err
      }
    }
  }
  purge(ids) {
    this.assertStorage()
    const count = this.transaction(() => {
      const mark = this.db.prepare('INSERT INTO removing VALUES (?,?)')
      const del = this.db.prepare('DELETE FROM entries WHERE id=?')
      const forget = this.db.prepare('DELETE FROM merged WHERE target=?')
      let n = 0
      for (const id of list(ids)) {
        const item = parse(this.lookup.get(checkId(id)))
        if (!item?.trashed) continue
        mark.run(id, checkExt(item.ext))
        forget.run(id)
        del.run(id)
        n++
      }
      return n
    })
    this.cleanupPurge()
    if (this.db.prepare('SELECT id FROM removing LIMIT 1').get())
      throw Error('部分文件正在使用，关闭后将于下次打开资源库时重试清理')
    return count
  }

  async analyze(src, thumb, ext) {
    const data = await (this.media || require('./media.cjs')).analyze(src, thumb, ext)
    const dimension = (n) => (Number.isFinite(n) && n > 0 ? n : 0)
    return {
      width: dimension(data.width),
      height: dimension(data.height),
      duration: dimension(data.duration),
      colors: list(data.colors).map((c) => c.toLowerCase()),
      phash: str(data.phash),
      meta: data.meta || {},
      thumb: Boolean(data.thumb && fs.existsSync(thumb))
    }
  }
  async matches(item, hash) {
    if (!item || item.trashed || item.hash !== hash) return false
    // Originals can be edited in Finder. A catalog digest only selects candidates.
    const file = original(this.root, item)
    try {
      const st = regular(file)
      return st.size === item.size && (await digest(file)) === hash && unchanged(st, regular(file))
    } catch {
      return false
    }
  }
  async reusable(hash, checked) {
    for (const row of this.byDigest.all(hash)) {
      const item = parse(row)
      if (item.trashed) continue
      checked?.add(item.id)
      if (await this.matches(item, hash)) {
        const live = parse(this.lookup.get(item.id))
        if (live && !live.trashed && live.hash === hash) return live
      }
    }
    return null
  }
  async ingest(src, opts, from = null, mergeId = null) {
    this.assertStorage()
    const st = regular(src)
    const parsed = path.parse(src)
    const ext = checkExt(from ? from.ext : parsed.ext.slice(1).toLowerCase())
    const hash = await digest(src)
    if (!unchanged(st, regular(src))) throw Error('读取过程中源文件有改动，请重试')
    const selectedFolders = list([opts.folderId, ...list(opts.folders)])
    const tags = list(opts.tags)
    const duplicate = opts.duplicate || 'reuse'
    const useExisting = (existing) => {
      if (!unchanged(st, regular(src))) throw Error('读取过程中源文件有改动，请重试')
      if (duplicate === 'skip' || opts.cancelled?.()) return null
      this.patch([existing.id], {
        addTags: tags,
        addFolders: selectedFolders,
        url: existing.url || str(opts.url),
        note: existing.note || str(opts.note)
      })
      return existing.id
    }
    let id = randomUUID()
    if (from) {
      if (st.size !== from.size || hash !== from.hash) throw Error('文件内容校验失败')
      if (mergeId) {
        const present = parse(this.lookup.get(mergeId))
        if (await this.matches(present, hash)) return null
        const mapped = this.db
          .prepare('SELECT target FROM merged WHERE source=? AND digest=?')
          .get(mergeId, hash)
        if (mapped && (await this.matches(parse(this.lookup.get(mapped.target)), hash))) return null
        if (!present) id = mergeId
      }
    } else if (duplicate !== 'copy') {
      const existing = await this.reusable(hash)
      if (existing) return useExisting(existing)
    }
    this.assertStorage()
    const dest = original(this.root, { id, ext })
    const thumb = preview(this.root, id)
    if (exists(dest) || exists(thumb)) throw Error('资源库存在同名的未登记文件，请先检查原件')
    this.db.prepare('INSERT INTO importing VALUES (?,?,?,?)').run(id, ext, host, process.pid)
    let committed = false,
      copied = false
    try {
      await copyExclusive(src, dest)
      copied = true
      // Files may still be changing in the download folder. Verify the copied bytes before indexing.
      const snapshot = regular(dest)
      if (snapshot.size !== st.size || (await digest(dest)) !== hash || !unchanged(st, regular(src)))
        throw Error('复制过程中源文件有改动，请重试')
      this.assertStorage()
      const media = await this.analyze(dest, thumb, ext)
      if (opts.cancelled?.()) return null
      // Verify candidate bytes outside SQLite. If another importer commits while
      // awaiting IO, recheck its new row before publishing a second copy.
      const reuse = duplicate !== 'copy' && !from
      while (!committed) {
        const checked = reuse ? new Set() : null
        if (checked) {
          const concurrent = await this.reusable(hash, checked)
          if (concurrent) return useExisting(concurrent)
        }
        if (opts.cancelled?.()) return null
        if (!unchanged(snapshot, regular(dest))) throw Error('生成预览时原件发生变化，请重试')
        committed = this.transaction(() => {
          if (
            checked &&
            this.byDigest.all(hash).some((row) => {
              const candidate = parse(row)
              return !candidate.trashed && !checked.has(candidate.id)
            })
          )
            return false
          const item = applyPatch(
            {
              id,
              hash,
              ext,
              size: st.size,
              ...media,
              name: nameOf(from ? from.name : str(opts.name) || parsed.name),
              tags: [],
              folders: [],
              added: from && Number.isFinite(from.added) ? from.added : now(),
              modified: from && Number.isFinite(from.modified) ? from.modified : now()
            },
            {
              tags: this.prefs.importIPTC && !from ? [...tags, ...list(media.meta.iptc)] : tags,
              folders: selectedFolders,
              rating: from?.rating ?? 0,
              pinned: from?.pinned ?? false,
              reviewed: from?.reviewed === true,
              shortlisted: false,
              trashed: false,
              note: from?.note ?? opts.note,
              url: from?.url ?? opts.url,
              annotations: from?.annotations || []
            },
            this.folderMap()
          )
          // Archive metadata represents the original selection, not new folder rules.
          if (from) item.tags = tags
          this.add.run(id, hash, JSON.stringify(item))
          if (mergeId && id !== mergeId)
            this.db.prepare('INSERT OR REPLACE INTO merged VALUES (?,?,?)').run(mergeId, hash, id)
          this.finishImport.run(id)
          return true
        })
      }
      return id
    } finally {
      if (!committed) {
        if (copied) {
          this.assertStorage()
          await removeTemp(dest)
          await removeTemp(thumb)
        }
        this.finishImport.run(id)
      }
    }
  }
  async importPaths(paths, opts = {}) {
    if (!Array.isArray(paths) || !['reuse', 'copy', 'skip'].includes(opts.duplicate ?? 'reuse'))
      throw Error('导入参数无效')
    const ids = new Set()
    const errors = []
    const jobs = []
    const folders = this.folderMap()
    let skipped = 0,
      done = 0
    const visit = async (src, parentId) => {
      if (opts.cancelled?.()) return
      try {
        const stat = await fsp.lstat(src)
        if (stat.isSymbolicLink()) {
          skipped++
          return
        }
        if (stat.isFile()) {
          jobs.push({ src, folderId: parentId })
          return
        }
        if (!stat.isDirectory()) {
          skipped++
          return
        }
        if (isLibrary(src)) {
          skipped++
          return
        }
        const children = await fsp.readdir(src)
        if (opts.preserveTree !== false) {
          const name = nameOf(path.basename(src))
          const folder =
            [...folders.values()].find((f) => f.name === name && f.parentId === parentId) ||
            this.folder({ name, parentId })
          folders.set(folder.id, folder)
          parentId = folder.id
        }
        for (const entry of children) {
          if (entry.startsWith('.') || entry.toLowerCase() === 'thumbs.db') continue
          if (opts.cancelled?.()) return
          await visit(path.join(src, entry), parentId)
        }
      } catch (err) {
        fail(errors, src, err, true)
      }
    }
    for (const src of paths) {
      if (typeof src !== 'string' || !path.isAbsolute(src)) throw Error('导入时需要绝对路径')
      try {
        const actual = await fsp.realpath(src)
        if (childOf(this.root, actual) || childOf(actual, this.root))
          throw Error('不能导入当前库的内部文件或上级目录')
        await visit(path.resolve(src), opts.folderId || null)
      } catch (err) {
        fail(errors, src, err, true)
      }
    }
    for (const job of jobs) {
      if (opts.cancelled?.()) break
      try {
        const id = await this.ingest(job.src, { ...opts, folderId: job.folderId })
        if (id) ids.add(id)
        else skipped++
      } catch (err) {
        fail(errors, job.src, err, true)
      }
      opts.onProgress?.({ done: ++done, total: jobs.length, name: path.basename(job.src) })
    }
    return { ids: [...ids], skipped, errors }
  }
  async cover(id, bytes) {
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 80 * 1024 * 1024)
      throw Error('请选择 80 MB 以内的有效封面图片')
    this.assertStorage()
    this.get(id)
    const tmp = preview(this.root, randomUUID())
    try {
      const jpg = await require('./image-engine.cjs')(bytes, { limitInputPixels: 100_000_000 })
        .autoOrient()
        .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer()
      this.assertStorage()
      await fsp.writeFile(tmp, jpg, { flag: 'wx' })
      return this.transaction(() => {
        const current = this.get(id)
        this.save({ ...current, thumb: true })
        fs.renameSync(tmp, preview(this.root, id))
        return id
      })
    } finally {
      this.assertStorage()
      await removeTemp(tmp)
    }
  }
  async rebuild(ids) {
    this.assertStorage()
    const selected = ids
      ? list(ids)
      : this.db
          .prepare('SELECT id FROM entries')
          .all()
          .map((r) => r.id)
    const result = { ids: [], skipped: 0, errors: [] }
    for (const id of selected) {
      const tmp = preview(this.root, randomUUID())
      try {
        const old = this.get(id)
        const file = original(this.root, old)
        const stat = regular(file)
        const hash = await digest(file)
        this.assertStorage()
        const media = await this.analyze(file, tmp, old.ext)
        const live = this.get(id)
        const current = regular(file)
        if (old.hash !== live.hash || !unchanged(stat, current)) {
          result.skipped++
          continue
        }
        this.assertStorage()
        if (media.thumb) fs.renameSync(tmp, preview(this.root, id))
        else fs.rmSync(preview(this.root, id), { force: true })
        this.save({ ...live, ...media, hash, size: current.size })
        result.ids.push(id)
      } catch (err) {
        fail(result.errors, id, err)
      } finally {
        this.assertStorage()
        await removeTemp(tmp)
      }
    }
    return result
  }

  destination(dir) {
    if (!path.isAbsolute(dir) || childOf(this.root, dir)) throw Error('请选择资源库以外的导出目录')
    checkDestination(dir)
    const real = fs.realpathSync(directory(dir, true))
    if (real !== dir) checkDestination(real)
    if (childOf(this.root, real)) throw Error('导出目录不能位于资源库内部')
    return real
  }
  async backup(destDir) {
    this.assertStorage()
    const parent = this.destination(destDir)
    const result = chooseFree(parent, this.name + '-' + timeName(), 'pichub')
    const stage = await fsp.mkdtemp(path.join(parent, '.pichub-backup-'))
    let catalog
    try {
      for (const sub of [ORIGINALS, PREVIEWS]) directory(path.join(stage, sub), true)
      this.db.prepare('VACUUM INTO ?').run(path.join(stage, CATALOG))
      catalog = openDb(stage, true)
      // The snapshot holds published entries only, never unfinished file operations.
      catalog.exec('DELETE FROM importing; DELETE FROM removing')
      const items = parsedItems(catalog)
      const resetThumb = catalog.prepare('UPDATE entries SET json=? WHERE id=?')
      for (const item of items) {
        this.assertStorage()
        const src = original(this.root, item)
        const dst = original(stage, item)
        regular(src)
        await copyExclusive(src, dst)
        if (regular(dst).size !== item.size || (await digest(dst)) !== item.hash)
          throw Error(item.name + ' 已被修改，请先重建索引再备份')
        const thumb = preview(this.root, item.id)
        if (item.thumb) {
          if (exists(thumb)) {
            regular(thumb)
            await copyExclusive(thumb, preview(stage, item.id))
          } else resetThumb.run(JSON.stringify({ ...item, thumb: false }), item.id)
        }
      }
      if (catalog.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('备份索引校验未通过')
      catalog.close()
      await fsp.rename(stage, result)
      return result
    } catch (err) {
      if (catalog?.isOpen) catalog.close()
      await fsp.rm(stage, { recursive: true, force: true })
      throw err
    }
  }
  async exportTo(ids, destDir, opts = {}) {
    this.assertStorage()
    const mode = opts.mode || 'files'
    if (!['files', 'tree', 'csv', 'pack', 'convert'].includes(mode)) throw Error('不支持的导出方式')
    const items = list(ids).map((id) => this.get(id))
    if (!items.length) throw Error('请先选择要导出的素材')
    const dir = this.destination(destDir)
    const folders = this.folderMap()
    const paths = [],
      errors = []
    const batchName = this.name + '-' + timeName()
    if (mode === 'csv') {
      const lines = [
        [
          'ID',
          'Name',
          'Extension',
          'Width',
          'Height',
          'Duration',
          'URL',
          'Annotation',
          'Comments',
          'Tags',
          'Folders',
          'Size',
          'Rating',
          'Imported At',
          'Modified At',
          'File Path'
        ]
      ]
      for (const i of items) {
        lines.push([
          i.id,
          i.name,
          i.ext,
          i.width,
          i.height,
          i.duration,
          i.url,
          i.note,
          i.annotations.map((a) => a.text).join('\n'),
          i.tags.join(', '),
          i.folders.map((id) => pathForExport(id, folders).join('/')).join(', '),
          i.size,
          i.rating,
          new Date(i.added).toISOString(),
          new Date(i.modified).toISOString(),
          original(this.root, i)
        ])
      }
      const dest = chooseFree(dir, batchName, 'csv')
      await fsp.writeFile(
        dest,
        '\uFEFF' + lines.map((line) => line.map(csvCell).join(',')).join('\r\n') + '\r\n',
        { flag: 'wx' }
      )
      return { count: items.length, paths: [dest], errors }
    }
    if (mode === 'pack') {
      const dest = chooseFree(dir, batchName, 'pichubpack')
      const needed = new Set(items.flatMap((i) => i.folders))
      for (const id of needed) {
        const parent = folders.get(id)?.parentId
        if (parent) needed.add(parent)
      }
      const selectedFolders = [...folders.values()].filter((f) => needed.has(f.id))
      await writePack(dest, items, selectedFolders, (item) => original(this.root, item))
      return { count: items.length, paths: [dest], errors }
    }
    let format = str(opts.format || 'png').toLowerCase()
    if (format === 'jpg') format = 'jpeg'
    if (mode === 'convert' && !['jpeg', 'png', 'webp'].includes(format)) throw Error('无效的图像格式')
    for (const item of items) {
      const source = original(this.root, item)
      const tree =
        mode === 'tree' && item.folders.length ? item.folders.map((id) => pathForExport(id, folders)) : [[]]
      for (const parts of tree) {
        let temp
        try {
          this.assertStorage()
          regular(source)
          let folder = dir
          for (const part of parts) {
            folder = directory(path.join(folder, part), true)
            if (isLibrary(folder)) throw Error('导出路径经过已有资源库，请更换导出位置')
          }
          const ext = mode === 'convert' ? (format === 'jpeg' ? 'jpg' : format) : item.ext
          if (mode === 'convert') {
            temp = path.join(folder, '.' + randomUUID() + '.' + ext)
            await (this.media || require('./media.cjs')).transform(source, temp, { ...opts, format })
          }
          const dest = chooseFree(folder, item.name, ext)
          await copyExclusive(temp || source, dest)
          paths.push(dest)
        } catch (err) {
          fail(errors, item.name, err)
        } finally {
          if (temp) await removeTemp(temp)
        }
      }
    }
    return { count: paths.length, paths, errors }
  }

  mergeFolders(incoming) {
    return this.transaction(() => {
      const local = this.folderMap()
      const mapped = new Map()
      const pending = new Map(incoming.map((f) => [checkId(f.id), f]))
      if (pending.size !== incoming.length) throw Error('文件夹清单含重复 ID')
      while (pending.size) {
        const before = pending.size
        for (const [source, f] of pending) {
          if (f.parentId && !mapped.has(f.parentId)) continue
          const parentId = f.parentId ? mapped.get(f.parentId) : null
          const name = nameOf(f.name)
          let dest = [...local.values()].find(
            (candidate) => candidate.name === name && candidate.parentId === parentId
          )
          if (!dest) {
            dest = this.folder({ parentId, name, color: str(f.color), autoTags: list(f.autoTags) })
            local.set(dest.id, dest)
          }
          mapped.set(source, dest.id)
          pending.delete(source)
        }
        if (pending.size === before) throw Error('来源文件夹存在循环或上级缺失')
      }
      return mapped
    })
  }
  async importLegacy(src) {
    const { openLegacy } = require('./library-legacy.cjs')
    const source = await openLegacy(src)
    const folders = this.mergeFolders(source.folders)
    const result = { ids: [], skipped: 0, errors: [] }
    const staging = await fsp.mkdtemp(path.join(this.root, '.migration-'))
    try {
      for (const entry of source.entries) {
        const file = path.join(staging, randomUUID())
        try {
          const item = await source.stage(entry, file)
          if (!item) {
            result.skipped++
            continue
          }
          const id = await this.ingest(
            file,
            { folders: item.folders.map((key) => folders.get(key)), tags: item.tags },
            item,
            item.id
          )
          if (id) result.ids.push(id)
          else result.skipped++
        } catch (err) {
          fail(result.errors, entry, err)
        } finally {
          await removeTemp(file)
        }
      }
    } finally {
      await fsp.rm(staging, { recursive: true, force: true })
    }
    return result
  }
  async merge(input) {
    this.assertStorage()
    if (!path.isAbsolute(input) || (await fsp.lstat(input)).isSymbolicLink())
      throw Error('请选择实际资源库目录或素材包文件')
    const src = await fsp.realpath(input)
    if (src === this.root) throw Error('不能合并资源库自身')
    const isPack = (await fsp.stat(src)).isFile()
    if (!isPack && /\.library$/i.test(src) && !fs.existsSync(path.join(src, CATALOG)))
      return this.importLegacy(src)
    let other, stage
    const result = { ids: [], skipped: 0, errors: [] }
    try {
      if (isPack) {
        other = readPack(src)
        stage = await fsp.mkdtemp(path.join(this.root, '.package-'))
      } else {
        directory(path.join(src, ORIGINALS))
        const db = openDb(src, false)
        try {
          db.exec('BEGIN')
          other = { items: parsedItems(db), folders: parsedFolders(db) }
        } finally {
          db.close()
        }
      }
      if (!Array.isArray(other.folders) || !Array.isArray(other.items)) throw Error('无效素材清单')
      const folders = this.mergeFolders(other.folders)
      for (const item of other.items) {
        if (item?.trashed) {
          result.skipped++
          continue
        }
        let file
        try {
          checkId(item.id)
          checkExt(item.ext)
          const opts = {
            tags: list(item.tags),
            folders: list(item.folders).map((key) => {
              if (!folders.has(key)) throw Error('缺少文件夹关系')
              return folders.get(key)
            })
          }
          if (isPack) {
            file = path.join(stage, randomUUID())
            await other.extract(item, file)
          } else file = original(src, item)
          const id = await this.ingest(file, opts, item, isPack ? null : item.id)
          if (id) result.ids.push(id)
          else result.skipped++
        } catch (err) {
          fail(result.errors, str(item?.name) || src, err)
        } finally {
          if (isPack && file) await removeTemp(file)
        }
      }
      return result
    } finally {
      other?.close?.()
      if (stage) await fsp.rm(stage, { recursive: true, force: true })
    }
  }
}

module.exports = { Library }
