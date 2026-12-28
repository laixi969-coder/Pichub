'use strict'
// A portable, versioned PICHUB package. Parts are streamed in bounded chunks so
// that large originals need neither whole-file buffers nor extraction paths from input.
const { DatabaseSync } = require('node:sqlite')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const fsp = fs.promises
const path = require('node:path')
const PACK_ID = 0x5048504b
const CHUNK = 1024 * 1024

async function writePack(dest, items, folders, source) {
  const temp = await fsp.mkdtemp(path.join(path.dirname(dest), '.pichub-pack-'))
  const file = path.join(temp, 'payload')
  let db
  try {
    db = new DatabaseSync(file)
    db.exec(
      'PRAGMA application_id=' +
        PACK_ID +
        '; PRAGMA user_version=1; BEGIN;' +
        'CREATE TABLE manifest (json TEXT NOT NULL);' +
        'CREATE TABLE parts (item TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (item,seq)) WITHOUT ROWID;'
    )
    db.prepare('INSERT INTO manifest VALUES (?)').run(JSON.stringify({ items, folders }))
    const put = db.prepare('INSERT INTO parts VALUES (?,?,?)')
    for (const item of items) {
      const src = source(item)
      if (!(await fsp.lstat(src)).isFile()) throw Error('原件位置无效：' + item.name)
      let offset = 0,
        actual = 0
      const hash = createHash('sha256')
      for await (const bytes of fs.createReadStream(src, { highWaterMark: CHUNK })) {
        hash.update(bytes)
        actual += bytes.length
        put.run(item.id, offset++, bytes)
      }
      if (actual !== item.size || hash.digest('hex') !== item.hash)
        throw Error('原件已变更，请重建索引：' + item.name)
    }
    db.exec('COMMIT')
    db.close()
    await fsp.copyFile(file, dest, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
  } finally {
    if (db?.isOpen) db.close()
    await fsp.rm(temp, { recursive: true, force: true })
  }
}

function readPack(src) {
  const db = new DatabaseSync(src, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON')
    if (
      db.prepare('PRAGMA application_id').get().application_id !== PACK_ID ||
      db.prepare('PRAGMA user_version').get().user_version !== 1
    )
      throw Error('不支持的 PICHUB 素材包格式')
    const manifest = JSON.parse(db.prepare('SELECT json FROM manifest LIMIT 1').get().json)
    const get = db.prepare('SELECT seq,data FROM parts WHERE item=? ORDER BY seq')
    return {
      items: manifest.items,
      folders: manifest.folders,
      async extract(item, file) {
        if (!Number.isSafeInteger(item.size) || item.size < 0) throw Error('素材包大小无效')
        const handle = await fsp.open(file, 'wx')
        try {
          let seq = 0,
            size = 0
          for (const p of get.iterate(item.id)) {
            if (
              seq++ !== p.seq ||
              !(p.data instanceof Uint8Array) ||
              p.data.length > CHUNK ||
              (size += p.data.length) > item.size
            )
              throw Error('素材包数据段无效')
            await handle.writeFile(p.data)
          }
          if (size !== item.size) throw Error('素材包中的原件不完整')
        } finally {
          await handle.close()
        }
      },
      close() {
        db.close()
      }
    }
  } catch (e) {
    db.close()
    throw e
  }
}

module.exports = { writePack, readPack }
