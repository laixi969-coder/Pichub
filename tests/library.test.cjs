'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const os = require('node:os')
const fs = require('node:fs')
const path = require('node:path')
const sharp = require('sharp')
const { Library } = require('../main/library.cjs')
const { checkLibraryAccess, duplicateGroups } = require('../main/tools.cjs')

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pichub-catalog-test-')))
  const handles = []
  const open = (name, media) => {
    const lib = new Library(path.resolve(dir, name), media)
    handles.push(lib)
    return lib
  }
  t.after(() => {
    for (const lib of handles) lib.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const put = (filename, bytes) => {
    const p = path.join(dir, filename)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, bytes)
    return p
  }
  return { dir, open, put, lib: open('图库.pichub') }
}
const image = async (w, h, color) =>
  sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .png()
    .toBuffer()
async function imported(lib, sources, opts) {
  const result = await lib.importPaths(sources, opts)
  assert.deepEqual(result.errors, [])
  return result.ids
}

test('托管嵌套目录，已加星和标注的素材离开源目录后仍可重开', async (t) => {
  const { lib, dir, open, put } = setup(t)
  put('源目录/海报/春日.PNG', await image(128, 36, '#ff0000'))
  put('源目录/草稿.md', '饮品')
  const progress = []
  const ids = await imported(lib, [path.join(dir, '源目录')], {
    tags: [' 甲 ', '甲', '乙'],
    onProgress: (p) => progress.push(p)
  })
  assert.equal(ids.length, 2)
  assert.equal(progress.at(-1).done, 2)
  const { items, folders } = lib.state()
  const pic = items.find((i) => i.ext === 'png')
  const sub = folders.find((f) => f.name === '海报'),
    parent = folders.find((f) => f.name === '源目录')
  assert.equal(sub.parentId, parent.id)
  assert.equal(pic.name, '春日')
  assert.deepEqual(pic.folders, [sub.id])
  assert.deepEqual(pic.tags, ['甲', '乙'])
  assert.equal(pic.width, 128)
  assert.equal(pic.height, 36)
  assert.match(pic.hash, /^[a-f0-9]{64}$/)
  assert.equal(pic.thumb, true)
  assert.match(pic.colors[0], /^#[a-f0-9]{6}$/)
  assert.equal((await sharp(lib.file(pic.id, true)).metadata()).format, 'jpeg')
  lib.patch(ids, {
    pinned: true,
    rating: 5,
    note: '待审',
    url: 'https://example.com/',
    annotations: [{ text: '瓶盖', x: 0.1, y: 0.2, w: 0.3, h: 0.4 }]
  })
  lib.setPrefs({ smart: [{ name: '要送审', min: 4 }] })
  lib.setPrefs({ actions: [{ name: '提交', keys: 'G' }] })
  fs.rmSync(path.join(dir, '源目录'), { recursive: true })
  lib.close()
  const reopened = open('图库.pichub')
  assert.equal(reopened.name, '图库')
  const stored = reopened.get(pic.id)
  assert.equal(stored.rating, 5)
  assert.equal(stored.pinned, true)
  assert.equal(stored.annotations[0].text, '瓶盖')
  assert.equal(reopened.state().prefs.actions[0].keys, 'G')
  assert.equal(reopened.state().prefs.smart[0].min, 4)
  assert.equal((await sharp(reopened.file(pic.id)).metadata()).width, 128)
})

test('多分类、自动标签、批量编辑事务回滚、解除分类与删除、还原与清空', async (t) => {
  const { lib, put } = setup(t)
  const parent = lib.folder({ name: '项目' })
  const a = lib.folder({ name: '客户', parentId: parent.id, autoTags: ['产品'] })
  const b = lib.folder({ name: '精选', color: '#ffaa00', autoTags: ['产品', '海报'] })
  assert.throws(() => lib.folder({ id: parent.id, parentId: a.id }), /自身/)
  const source = put('旧稿.txt', 'old')
  const [one, two] = await imported(lib, [source, put('预选.txt', 'other')], { folderId: a.id })
  assert.throws(
    () =>
      lib.patchMany([
        [one, { name: 'A' }],
        [two, { rating: 10 }]
      ]),
    /评分/
  )
  assert.equal(lib.get(one).name, '旧稿')
  assert.equal(
    lib.patchMany([
      [one, { name: 'A' }],
      [two, { name: 'B' }]
    ]),
    2
  )
  lib.patch([one], { addFolders: [b.id, b.id] })
  assert.deepEqual(lib.get(one).tags, ['产品', '海报'])
  assert.deepEqual(lib.get(one).folders, [a.id, b.id])
  assert.equal(lib.removeFolder(parent.id, false), 2)
  assert.deepEqual(lib.get(one).folders, [b.id])
  assert.deepEqual(lib.get(two).folders, [])
  assert.equal(lib.removeFolder(b.id, true), 1)
  assert.equal(lib.get(one).trashed, true)
  assert.equal(lib.get(two).trashed, false)
  lib.patch([one], { trashed: false, addTags: ['新'], removeTags: ['产品'] })
  assert.deepEqual(lib.get(one).tags, ['海报', '新'])
  assert.equal(lib.purge([one]), 0)
  const managed = lib.file(one)
  lib.patch([one], { trashed: true })
  assert.equal(lib.purge([one, two]), 1)
  assert.equal(lib.purge([one]), 0)
  assert.equal(fs.existsSync(managed), false)
  assert.equal(fs.readFileSync(source, 'utf8'), 'old')
  assert.equal(lib.state().items[0].id, two)
})

test('重复策略与工作线程的完整内容校验，改中间一个字节即分开', async (t) => {
  const { lib, put } = setup(t)
  const original = Buffer.alloc(160 * 1024, 42)
  const modified = Buffer.from(original)
  modified[24 * 1024] = 41
  const a = put('A.bin', original),
    b = put('B.bin', original),
    c = put('C.bin', modified)
  const [id] = await imported(lib, [a], { tags: ['首'] })
  assert.deepEqual(await imported(lib, [b], { duplicate: 'reuse', tags: ['其他'] }), [id])
  assert.deepEqual(lib.get(id).tags, ['首', '其他'])
  assert.equal((await lib.importPaths([b], { duplicate: 'skip' })).skipped, 1)
  const [copy, different] = await imported(lib, [b, c], { duplicate: 'copy' })
  assert.notEqual(copy, id)
  assert.notEqual(lib.get(different).hash, lib.get(id).hash)
  assert.deepEqual(await duplicateGroups(lib.state().items, {}), [[copy, id]])
  lib.patch([copy], { trashed: true })
  assert.deepEqual(await duplicateGroups(lib.state().items, {}), [])
})

test('文件夹树安全导出、CSV 引用与公式转义、转换不改原件', async (t) => {
  const { lib, dir, put } = setup(t)
  const parent = lib.folder({ name: '饮品' }),
    f = lib.folder({ name: '../../夏天', parentId: parent.id })
  const bytes = await image(120, 60, 'blue')
  const [id] = await imported(lib, [put('logo.png', bytes)], {
    folders: [parent.id, f.id],
    tags: ['water'],
    note: '=secret,"a"\nB'
  })
  const dest = path.join(dir, '分享')
  const tree = await lib.exportTo([id], dest, { mode: 'tree' })
  assert.equal(tree.paths.length, 2)
  for (const file of tree.paths) {
    assert.ok(file.startsWith(path.join(dest, '饮品') + path.sep))
    assert.deepEqual(fs.readFileSync(file), bytes)
  }
  const more = await lib.exportTo([id], dest, { mode: 'tree' })
  assert.notEqual(more.paths[0], tree.paths[0])
  const csv = fs.readFileSync((await lib.exportTo([id], dest, { mode: 'csv' })).paths[0], 'utf8')
  assert.match(csv, /^\uFEFF"ID"/)
  assert.match(csv, /"'=secret,""a""\nB"/)
  const { paths, errors } = await lib.exportTo([id], dest, { mode: 'convert', format: 'webp', width: 60 })
  assert.deepEqual(errors, [])
  const m = await sharp(paths[0]).metadata()
  assert.deepEqual([m.width, m.height, m.format], [60, 30, 'webp'])
  assert.deepEqual(fs.readFileSync(lib.file(id)), bytes)
  await assert.rejects(lib.exportTo([id], lib.root, { mode: 'files' }), /资源库/)
})

test('自包含素材包含大文件、分层、链接、标签与标注，重新导入创建新 ID', async (t) => {
  const { lib, open, put, dir } = setup(t)
  const root = lib.folder({ name: '海报' })
  const folder = lib.folder({ name: '图标', parentId: root.id })
  const url = 'https://example.com/photos?id=1'
  const large = Buffer.alloc(2500000, 82)
  const ids = await imported(
    lib,
    [put('来源.url', '[InternetShortcut]\r\nURL=' + url), put('示例.bin', large)],
    { folderId: folder.id, url, tags: ['红色'] }
  )
  lib.patch(ids, { annotations: [{ id: 'a', text: '重要', time: 30 }], rating: 4 })
  lib.setPrefs({ tagGroups: [{ name: '不应带出' }] })
  const pack = (await lib.exportTo(ids, dir, { mode: 'pack' })).paths[0]
  const target = open('B')
  const result = await target.merge(pack)
  assert.deepEqual(result.errors, [])
  assert.equal(result.ids.length, 2)
  assert.ok(result.ids.every((id) => !ids.includes(id)))
  const state = target.state()
  assert.deepEqual(state.prefs, {})
  const item = state.items.find((i) => i.name === '来源')
  assert.deepEqual(item.tags, ['红色'])
  assert.equal(item.annotations[0].text, '重要')
  assert.equal(item.url, url)
  assert.equal(state.folders.find((f) => f.id === item.folders[0]).name, '图标')
  assert.equal(state.folders.length, 2)
  assert.deepEqual(fs.readFileSync(target.file(state.items.find((i) => i.ext === 'bin').id)), large)
  assert.equal((await target.merge(pack)).ids.length, 2)
})

test('备份可独立打开，重建刷新内容摘要，合库幂等且同 ID 内容变更保留两份', async (t) => {
  const { lib, open, put, dir } = setup(t)
  const [a, b] = await imported(lib, [
    put('剪贴板.png', await image(18, 36, 'green')),
    put('内容.txt', 'revision 1')
  ])
  lib.patch([a], { trashed: true })
  lib.setPrefs({ actions: ['check'] })
  const backupPath = await lib.backup(dir)
  assert.equal(checkLibraryAccess(backupPath, { write: true }).ok, true)
  const backup = open(backupPath)
  assert.equal(backup.get(a).trashed, true)
  assert.equal(backup.prefs.actions[0], 'check')
  assert.equal(fs.existsSync(backup.file(a, true)), true)
  fs.writeFileSync(lib.file(b), 'revision 2')
  await assert.rejects(lib.backup(dir), /重建索引/)
  assert.deepEqual((await lib.rebuild([b])).ids, [b])
  assert.notEqual(lib.get(b).hash, backup.get(b).hash)
  assert.equal(fs.readFileSync(backup.file(b), 'utf8'), 'revision 1')
  const x = open('X')
  assert.deepEqual((await x.merge(backupPath)).ids, [b])
  assert.equal((await x.merge(backupPath)).ids.length, 0)
  assert.equal((await x.merge(lib.root)).ids.length, 1)
  assert.equal((await x.merge(lib.root)).ids.length, 0)
  assert.equal(x.state().items.length, 2)
  assert.equal(lib.state().items.length, 2)
})

test('进度与取消、错误按项返回，不留下半条数据', async (t) => {
  const { lib, put, dir } = setup(t)
  let cancelled = false
  const result = await lib.importPaths([path.join(dir, '不存在'), put('a.txt', 'a'), put('b.txt', 'b')], {
    onProgress() {
      cancelled = true
    },
    cancelled: () => cancelled
  })
  assert.equal(result.errors.length, 1)
  assert.equal(result.ids.length, 1)
  assert.equal(lib.state().items.length, 1)
  const broken = await lib.importPaths([put('c.txt', 'c')], { folderId: 'invalid' })
  assert.equal(broken.errors.length, 1)
  assert.equal(fs.readdirSync(path.join(lib.root, 'originals')).length, 1)
  assert.equal((await lib.importPaths([lib.file(result.ids[0])])).errors.length, 1)
  assert.throws(() => lib.file('../bad'), /无效/)
})

test('视觉相似度阈值可调，纯色防误合并，去除回收站与重复 ID', async () => {
  const one = { id: 'a', phash: 'ff00ff00ff00ff00' }
  const two = { id: 'b', phash: 'ff00ff00ff00ff01' }
  const items = [one, two, one, { id: 'd', trashed: true, phash: one.phash }, { id: 'x', phash: '' }]
  assert.deepEqual(await duplicateGroups(items, { similar: true, threshold: 98 }), [['a', 'b']])
  assert.deepEqual(await duplicateGroups(items, { similar: true, threshold: 99 }), [])
  const solids = ['#ff0000', '#0000ff', '#fe0000'].map((c, i) => ({
    id: String(i),
    phash: '8000000000000000',
    colors: [c]
  }))
  assert.deepEqual(await duplicateGroups(solids, { similar: true, threshold: 100 }), [['0', '2']])
})

test('只读迁移合成旧版库，保留嵌套目录、星级、来源、备注、标注和标签，不导入废纸篓/受保护项目', async (t) => {
  const { lib, put, dir } = setup(t)
  const root = path.join(dir, 'legacy.library')
  const tree = {
    folders: [
      { id: 'CLIENT', name: '品牌', children: [{ id: 'SPRING', name: '春季' }] },
      { id: 'HIDDEN', name: '保密', password: 'fake-marker' }
    ]
  }
  put('legacy.library/metadata.json', JSON.stringify(tree))
  const bytes = await image(300, 150, '#f55044')
  const info = {
    name: '海报',
    ext: 'png',
    size: bytes.length,
    width: 300,
    height: 150,
    star: 4,
    tags: ['饮品', '活动'],
    folders: ['SPRING'],
    url: 'https://example.com/spring',
    annotation: '请核对构图',
    comments: [{ annotation: '标题', x: 30, y: 15, width: 60, height: 30 }],
    modificationTime: 1600012345678,
    lastModified: 1600012345679
  }
  for (const [id, extra] of [
    ['A', {}],
    ['B', { isDeleted: true }],
    ['C', { folders: ['HIDDEN'] }],
    ['D', { isLocked: true }],
    ['E', { isEncrypted: true }],
    ['F', { password: 'protected' }]
  ]) {
    put('legacy.library/images/' + id + '.info/metadata.json', JSON.stringify({ ...info, id, ...extra }))
    put('legacy.library/images/' + id + '.info/海报.png', bytes)
    put('legacy.library/images/' + id + '.info/海报_thumbnail.png', Buffer.alloc(5))
  }
  function snapshot(root) {
    return fs
      .readdirSync(root, { recursive: true })
      .sort()
      .map((rel) => {
        const f = path.join(root, rel),
          st = fs.statSync(f)
        return [rel, st.mtimeMs, st.isFile() ? fs.readFileSync(f) : null]
      })
  }
  const before = snapshot(root)
  const result = await lib.merge(root)
  assert.deepEqual(result.errors, [])
  assert.equal(result.skipped, 5)
  assert.equal(result.ids.length, 1)
  const item = lib.get(result.ids[0])
  assert.equal(item.id, 'f1e6e6dd-90fa-866e-a965-e0f6fc27809d', '保留 1.0 迁入的素材 ID')
  assert.equal(item.rating, 4)
  assert.equal(item.name, '海报')
  assert.deepEqual(item.tags, info.tags)
  assert.equal(item.note, info.annotation)
  assert.equal(item.url, info.url)
  assert.equal(item.added, info.modificationTime)
  assert.equal(item.annotations[0].x, 0.1)
  assert.equal(item.annotations[0].h, 0.2)
  assert.equal(item.annotations[0].text, '标题')
  assert.equal(item.thumb, true)
  const folders = lib.state().folders
  assert.equal(folders.length, 2)
  const sub = folders.find((f) => f.id === item.folders[0])
  assert.equal(sub.name, '春季')
  assert.equal(folders.find((f) => f.id === sub.parentId).name, '品牌')
  assert.deepEqual(fs.readFileSync(lib.file(item.id)), bytes)
  assert.deepEqual(await lib.merge(root), { ids: [], skipped: 6, errors: [] })
  assert.deepEqual(snapshot(root), before)
  fs.renameSync(root, root + '.away')
  assert.deepEqual(fs.readFileSync(lib.file(item.id)), bytes)
})
test('旧版导入拒绝来源链接、越界路径和缺失原件，仅对合法材料建立记录', async (t) => {
  const { lib, dir, put } = setup(t)
  const root = path.join(dir, '测试.library')
  const outside = put('外部.txt', '外部')
  put('测试.library/metadata.json', '{"folders":[]}')
  for (const id of ['OK', 'TRAV', 'MISSING', 'LINK']) {
    const data = { id, name: id === 'TRAV' ? '../../外部' : '文件', ext: 'txt' }
    put('测试.library/images/' + id + '.info/metadata.json', JSON.stringify(data))
  }
  put('测试.library/images/OK.info/文件.txt', '来源')
  put('测试.library/images/MISSING.info/文件_thumbnail.png', '仅有缩略图')
  if (process.platform !== 'win32') {
    fs.symlinkSync(outside, path.join(root, 'images/LINK.info/文件.txt'))
    fs.symlinkSync(path.join(root, 'images/OK.info'), path.join(root, 'images/ALIAS.info'))
    fs.symlinkSync(root, root + '.link')
    await assert.rejects(lib.merge(root + '.link'), /实际资源库/)
  }
  const result = await lib.merge(root)
  assert.equal(result.errors.length, process.platform === 'win32' ? 3 : 4)
  assert.equal(result.ids.length, 1)
  assert.equal(fs.readFileSync(lib.file(result.ids[0]), 'utf8'), '来源')
  assert.equal(fs.readFileSync(outside, 'utf8'), '外部')
})

test('复制完成后进程异常退出，重开仅清理未提交记录并能重试', async (t) => {
  const { dir, lib, put, open } = setup(t)
  const [old] = await imported(lib, [put('原有.txt', 'keep')])
  const source = put('中断.txt', 'recover')
  const root = lib.root
  lib.close()
  const stage = require('node:child_process').spawnSync(
    process.execPath,
    [
      '-e',
      `
    const {Library}=require(process.argv[1])
    const lib=new Library(process.argv[2],{async analyze(_,thumb) {
      require("node:fs").writeFileSync(thumb,"unfinished")
      process.exit(72)
    }})
    lib.importPaths([process.argv[3]])
  `,
      require.resolve('../main/library.cjs'),
      root,
      source
    ],
    {
      cwd: dir,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 10000
    }
  )
  assert.equal(stage.status, 72, stage.stderr.toString())
  assert.equal(fs.readdirSync(path.join(root, 'originals')).length, 2)
  const live = open(root)
  assert.equal(fs.readFileSync(live.file(old), 'utf8'), 'keep')
  assert.equal(live.state().items.length, 1)
  assert.equal(fs.readdirSync(path.join(root, 'originals')).length, 1)
  assert.deepEqual(fs.readdirSync(path.join(root, 'previews')), [])
  const [id] = await imported(live, [source])
  assert.equal(fs.readFileSync(live.file(id), 'utf8'), 'recover')
  assert.equal(fs.readFileSync(source, 'utf8'), 'recover')
})

test('同尺寸外部编辑后扫描和重复导入校验当前原件，缺失文件不参与', async (t) => {
  const { lib, put } = setup(t)
  const source = put('文件.bin', 'AAAA')
  const [a, b] = await imported(lib, [source, source], { duplicate: 'copy' })
  const scan = () => duplicateGroups(lib.state().items, {}, lib.root)
  assert.deepEqual(await scan(), [[b, a]])
  fs.writeFileSync(lib.file(a), 'BBBB')
  assert.deepEqual(await scan(), [])
  fs.writeFileSync(lib.file(b), 'BBBB')
  const [c] = await imported(lib, [source])
  assert.ok(c !== a && c !== b)
  assert.deepEqual(await scan(), [[b, a]])
  assert.equal(fs.readFileSync(lib.file(c), 'utf8'), 'AAAA')
  fs.unlinkSync(lib.file(a))
  assert.deepEqual(await scan(), [])
})

test('手动设置封面只替换预览，错误输入保留上一张，备份保留封面，重建可重置', async (t) => {
  const { lib, open, dir, put } = setup(t)
  const bytes = await image(120, 45, '#123456')
  const [id] = await imported(lib, [put('封面测试.png', bytes)])
  const before = lib.get(id)
  const custom = new Uint8Array(await image(1000, 500, '#ff0000'))
  assert.equal(await lib.cover(id, custom), id)
  const after = lib.get(id)
  assert.equal(after.thumb, true)
  assert.ok(after.modified >= before.modified)
  assert.deepEqual({ ...after, modified: before.modified }, before)
  assert.deepEqual(fs.readFileSync(lib.file(id)), bytes)
  const jpg = fs.readFileSync(lib.file(id, true))
  const meta = await sharp(jpg).metadata()
  assert.deepEqual([meta.width, meta.height, meta.format], [640, 320, 'jpeg'])
  await assert.rejects(lib.cover(id, new Uint8Array([1, 2, 3])))
  await assert.rejects(lib.cover(id, '/untrusted/path'))
  assert.deepEqual(fs.readFileSync(lib.file(id, true)), jpg)
  const backup = open(await lib.backup(dir))
  assert.deepEqual(fs.readFileSync(backup.file(id, true)), jpg)
  assert.deepEqual((await lib.rebuild([id])).ids, [id])
  assert.equal((await sharp(lib.file(id, true)).metadata()).width, 120)
  assert.deepEqual(fs.readFileSync(lib.file(id)), bytes)
  assert.equal(lib.get(id).hash, before.hash)
})

test('备份不遗留失效缩略图，重建可恢复，原件目录丢失不新建空库', async (t) => {
  const { lib, dir, open, put } = setup(t)
  const [id] = await imported(lib, [put('图像.png', await image(32, 64, 'blue'))])
  fs.unlinkSync(lib.file(id, true))
  const saved = await lib.backup(dir)
  const backup = open(saved)
  assert.equal(backup.get(id).thumb, false)
  assert.equal(fs.existsSync(backup.file(id, true)), false)
  assert.deepEqual((await backup.rebuild()).ids, [id])
  assert.equal(backup.get(id).thumb, true)
  backup.close()
  const originals = path.join(saved, 'originals')
  fs.renameSync(originals, originals + '.old')
  assert.throws(() => open(saved), /缺少原件/)
  assert.equal(fs.existsSync(originals), false)
  fs.renameSync(originals + '.old', originals)
  fs.renameSync(path.join(saved, 'catalog.sqlite'), path.join(saved, 'catalog.old'))
  assert.throws(() => open(saved), /缺少 PICHUB/)
  assert.equal(fs.existsSync(path.join(saved, 'catalog.sqlite')), false)
})

test('防止把其他库连同敏感文件当普通目录导入，防止删除被重定向到库外的文件', async (t) => {
  const { lib, dir, put } = setup(t)
  put('外部/旧.library/images/X.info/原件.png', 'private')
  put('外部/旧.library/metadata.json', '{}')
  put('外部/其他库/catalog.sqlite', 'other')
  put('外部/其他库/originals/内容.bin', 'private')
  const file = put('外部/导入.txt', 'allowed')
  const result = await lib.importPaths([path.join(dir, '外部')])
  assert.equal(result.skipped, 2)
  assert.equal(result.ids.length, 1)
  const [id] = result.ids
  lib.patch([id], { trashed: true })
  const originals = path.join(lib.root, 'originals')
  const elsewhere = put('外部/重定向/' + path.basename(lib.file(id)), 'do not delete')
  fs.renameSync(originals, originals + '.old')
  fs.symlinkSync(path.dirname(elsewhere), originals, 'dir')
  assert.throws(() => lib.purge([id]), /目录/)
  assert.equal((await lib.importPaths([file])).errors.length, 1)
  await assert.rejects(lib.backup(dir), /目录/)
  assert.equal(fs.readFileSync(elsewhere, 'utf8'), 'do not delete')
  fs.unlinkSync(originals)
  fs.renameSync(originals + '.old', originals)
  assert.equal(lib.get(id).trashed, true)
  assert.equal(fs.readFileSync(lib.file(id), 'utf8'), 'allowed')
})

test('移出文件夹再撤销，保留先前手动去除自动标签的决定', async (t) => {
  const { lib, put } = setup(t)
  const folder = lib.folder({ name: '项目', autoTags: ['春季'] })
  const [id] = await imported(lib, [put('sample.txt', 'PicHub')], { folderId: folder.id })
  assert.deepEqual(lib.get(id).tags, ['春季'])
  lib.patch([id], { removeTags: ['春季'], addTags: ['定稿'] })
  const { tags, folders } = lib.get(id)
  lib.patch([id], { removeFolders: [folder.id] })
  lib.patchMany([[id, { tags, folders }]], { restore: true })
  assert.deepEqual(lib.get(id).folders, [folder.id])
  assert.deepEqual(lib.get(id).tags, ['定稿'])
})

test('删除项目并清理素材时，只清理没有其他归属的素材', async (t) => {
  const { lib, put } = setup(t)
  const root = lib.folder({ name: '春季' })
  const child = lib.folder({ name: '海报', parentId: root.id })
  const other = lib.folder({ name: '品牌' })
  const [shared, only] = await imported(lib, [put('主图.txt', '主图'), put('草案.txt', '草案')], {
    folderId: child.id
  })
  lib.patch([shared], { addFolders: [root.id, other.id] })
  assert.equal(lib.removeFolder(root.id, true), 2)
  assert.equal(lib.get(only).trashed, true)
  assert.equal(lib.get(shared).trashed, false)
  assert.deepEqual(lib.get(shared).folders, [other.id])
  assert.equal(lib.purge([shared, only]), 1)
  assert.equal(fs.readFileSync(lib.file(shared), 'utf8'), '主图')
})

test('应用运行时替换原件目录，拒绝清空旧废纸篓，不删除新目录同名资料', async (t) => {
  const { lib, put } = setup(t)
  const [id] = await imported(lib, [put('原件.txt', '原件')])
  lib.patch([id], { trashed: true })
  const target = lib.file(id),
    dir = path.dirname(target)
  fs.renameSync(dir, dir + '.old')
  fs.mkdirSync(dir)
  fs.writeFileSync(target, '刚恢复的资料')
  let error
  try {
    lib.purge([id])
  } catch (e) {
    error = e
  }
  assert.equal(fs.existsSync(target), true)
  assert.equal(fs.readFileSync(target, 'utf8'), '刚恢复的资料')
  assert.match(error?.message || '', /重新打开/)
  fs.renameSync(dir, dir + '.restored')
  fs.renameSync(dir + '.old', dir)
  assert.equal(lib.get(id).trashed, true)
  assert.equal(fs.readFileSync(target, 'utf8'), '原件')
})

test('合并旧库时，本库废纸篓内的同 ID 记录不能吞掉原件；重试不再创建副本', async (t) => {
  const { lib, open, put } = setup(t)
  const [id] = await imported(lib, [put('要归档.txt', '资料')])
  const dest = open('目标库')
  assert.deepEqual((await dest.merge(lib.root)).ids, [id])
  dest.patch([id], { trashed: true })
  const result = await dest.merge(lib.root)
  assert.equal(result.ids.length, 1)
  assert.notEqual(result.ids[0], id)
  assert.equal(dest.get(id).trashed, true)
  assert.equal(dest.get(result.ids[0]).trashed, false)
  assert.equal((await dest.merge(lib.root)).skipped, 1)
  assert.equal(dest.purge([id]), 1)
  assert.equal((await dest.merge(lib.root)).skipped, 1)
  assert.equal(fs.readFileSync(dest.file(result.ids[0]), 'utf8'), '资料')
})

test('树形导出不能沿同名分类写回本库或其他资源库', async (t) => {
  const { lib, open, dir, put } = setup(t)
  const other = open('归档.pichub')
  const targets = []
  for (const root of [lib.root, other.root]) {
    const folder = lib.folder({ name: path.basename(root) })
    targets.push(lib.folder({ name: 'originals', parentId: folder.id }).id)
  }
  const [id] = await imported(lib, [put('稿件.txt', '稿件')], { folders: targets })
  const result = await lib.exportTo([id], dir, { mode: 'tree' })
  assert.equal(result.count, 0)
  assert.equal(result.errors.length, 2)
  assert.equal(fs.readdirSync(path.join(lib.root, 'originals')).length, 1)
  assert.equal(fs.readdirSync(path.join(other.root, 'originals')).length, 0)
  await assert.rejects(lib.exportTo([id], path.join(other.root, 'previews')), /资源库/)
})

test('同一份素材并发收录时默认只存一份，保留每次追加的标签和归属', async (t) => {
  const { open, put } = setup(t)
  let release,
    started = 0
  const ready = new Promise((resolve) => (release = resolve))
  const lib = open('并发.pichub', {
    async analyze() {
      if (++started === 2) release()
      await ready
      return {}
    }
  })
  const src = put('相同内容.txt', '相同')
  const a = lib.folder({ name: '春季' })
  const b = lib.folder({ name: '秋季' })
  const [[first], [second]] = await Promise.all([
    imported(lib, [src], { folderId: a.id, tags: ['新品'] }),
    imported(lib, [src], { folderId: b.id, tags: ['海报'] })
  ])
  assert.equal(first, second)
  assert.deepEqual(lib.get(first).tags.sort(), ['新品', '海报'].sort())
  assert.deepEqual(lib.get(first).folders.sort(), [a.id, b.id].sort())
  assert.equal(fs.readdirSync(path.join(lib.root, 'originals')).length, 1)
})

test('只有真实的文件导入可以重试，迁移错误不把素材名称当成本地路径', async (t) => {
  const { lib, dir, open, put } = setup(t)
  const source = put('用户资料/François O’Neil 🌱.txt', '原始参考')
  const missing = path.join(dir, '不存在.jpg')
  const badImport = await lib.importPaths([missing])
  assert.equal(badImport.errors[0].path, missing)
  const [id] = await imported(lib, [source])
  lib.patch([id], { name: source })
  fs.unlinkSync(lib.file(id))
  const target = open('目标.pichub')
  const result = await target.merge(lib.root)
  assert.equal(result.errors.length, 1)
  assert.equal(result.errors[0].name, path.basename(source))
  assert.equal(result.errors[0].path, undefined)
  assert.equal(target.state().items.length, 0)
  assert.equal(fs.readFileSync(source, 'utf8'), '原始参考')
})

test('旧版素材的文件夹关系损坏时不允许推断为公开素材', async (t) => {
  const { lib, dir, put } = setup(t)
  const root = path.join(dir, '旧.library')
  put('旧.library/metadata.json', JSON.stringify({ folders: [{ id: 'secret', isLocked: true }] }))
  put(
    '旧.library/images/S.info/metadata.json',
    JSON.stringify({ id: 'S', name: '资料', ext: 'txt', folders: 'secret' })
  )
  put('旧.library/images/S.info/资料.txt', '仅保留来源')
  const result = await lib.merge(root)
  assert.equal(result.ids.length, 0)
  assert.equal(result.errors.length, 1)
  assert.match(result.errors[0].message, /文件夹关系/)
  assert.equal(result.errors[0].path, undefined)
})
