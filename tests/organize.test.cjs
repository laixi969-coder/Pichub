const test = require('node:test')
const assert = require('node:assert/strict')
const { selectedItems, groupItems, planGroups, applyPlan } = require('../src/organize.js')

const item = (id, values = {}) => ({ id, ext: 'png', name: id, tags: [], folders: [], url: '', ...values })
const draft = (groups, folders = [], choices = [], selection = [], template) =>
  planGroups(groups, folders, new Map(choices), new Map(selection), template)

test('整理范围严格采用传入 ID，不扩展空选择，排除重复、已删除和不存在项', () => {
  const items = [item('a'), item('b'), item('c', { trashed: true })]
  assert.deepEqual(selectedItems(items, ['b', 'b', 'missing', 'c']), [items[1]])
  assert.deepEqual(selectedItems(items, []), [])
  assert.deepEqual(selectedItems(items), [])
})

test('域名只读来源字段，同站不同协议归为一组，空来源默认不选', () => {
  const groups = groupItems(
    [
      item('1', { url: 'https://www.EXAMPLE.org/page?secret=none' }),
      item('2', { url: 'http://example.org:8080/' }),
      item('3', { url: 'file:///tmp/test' }),
      item('4', { url: 'https://' }),
      item('5', { url: 'https://images.example.org/123' })
    ],
    'domain'
  )
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.length]),
    [
      ['example.org', 2],
      ['images.example.org', 1],
      ['无有效来源', 2]
    ]
  )
  const plan = draft(groups)
  assert.equal(plan.checked, 3)
  assert.equal(plan.create.size, 2)
  assert.equal(plan.changes.length, 3)
})

test('多标签只进一个最常见组，频次相同取首个，重复别名不虚增频次', () => {
  const groups = groupItems(
    [
      item('1', { tags: ['LOGO', 'logo', '字形'] }),
      item('2', { tags: ['字形', '海报'] }),
      item('3', { tags: ['海报', '字形'] }),
      item('4', { tags: ['海报', '图案'] }),
      item('5', { tags: ['单项', '单项'] })
    ],
    'tag'
  )
  const byName = Object.fromEntries(groups.map((g) => [g.label, g.items.map((i) => i.id)]))
  assert.deepEqual(byName, { 字形: ['1', '2'], 海报: ['3', '4'], 无共同标签: ['5'] })
  assert.equal(draft(groups).checked, 4)
})

test('文件名前缀归并中文编号、括号和分隔符，独立名称默认不创建文件夹', () => {
  const groups = groupItems(
    ['海报02', '海报-01', '【春季】竖版', '春季_方形', '单图', '023'].map((x) => item(x)),
    'prefix'
  )
  assert.deepEqual(new Set(groups.filter((g) => g.known).map((g) => g.label)), new Set(['海报', '春季']))
  assert.equal(draft(groups).changes.length, 4)
})

test('同名根目录自动复用，子目录通过 ID 映射，排除项与已归类项不传到批量更新', async () => {
  const items = [
    item('a', { folders: ['old'], tags: ['保留'] }),
    item('b', { folders: ['r'] }),
    item('c'),
    item('d', { ext: 'wav' })
  ]
  const folders = [
    { id: 'r', name: '图片', parentId: null },
    { id: 'n', parentId: 'r', name: '音频' }
  ]
  const before = structuredClone(items)
  const groups = groupItems(items, 'type')
  const plan = draft(groups, folders, [['type:音频', { folderId: 'n' }]], [['c', false]])
  assert.equal(plan.create.size, 0)
  assert.equal(plan.targets, 2)
  assert.equal(plan.checked, 3)
  assert.equal(plan.already, 1)
  const calls = []
  await applyPlan(plan, assert.fail, (entries) => calls.push(entries))
  assert.deepEqual(calls, [
    [
      ['a', { addFolders: ['r'] }],
      ['d', { addFolders: ['n'] }]
    ]
  ])
  assert.deepEqual(items, before)
})

test('同名新目标只建一次，手动名字冲突可复用，首次命名模板只为有素材的类型建目录', async () => {
  const groups = groupItems([item('a'), item('b', { ext: 'mp4' })], 'type')
  const choices = groups.map((g, i) => [g.key, { name: i ? 'Design' : ' design ' }])
  const plan = draft(groups, [], choices)
  const calls = [],
    batch = []
  assert.equal(plan.create.size, 1)
  await applyPlan(
    plan,
    async (...args) => {
      calls.push(args)
      return { id: 'root' }
    },
    (entries) => batch.push(entries)
  )
  assert.deepEqual(calls, [['folder', { name: 'design', parentId: null }]])
  assert.equal(batch.length, 1)
  assert.equal(batch[0].length, 2)
  for (const [, p] of batch[0]) assert.deepEqual(p, { addFolders: ['root'] })
  const reused = draft(groups, [{ id: 'r', name: 'DESIGN', parentId: null }], choices)
  assert.equal(reused.create.size, 0)
  assert.equal(reused.targets, 1)
  const design = draft(groups, [], [], [], 'design')
  assert.deepEqual(new Set(design.create.values()), new Set(['图像参考', '动效参考']))
})

test('空目标、已移除目标和建目录失败均不会提前改写素材，无变更不发送命令', async () => {
  const groups = groupItems([item('a')], 'type')
  for (const choice of [{ name: ' ' }, { name: '..' }, { folderId: 'gone' }]) {
    const plan = draft(groups, [], [[groups[0].key, choice]])
    assert.equal(plan.invalid, 1)
    await assert.rejects(applyPlan(plan, assert.fail, assert.fail), /文件夹/)
  }
  await assert.rejects(
    applyPlan(
      draft(groups),
      async () => {
        throw Error('空间不足')
      },
      assert.fail
    ),
    /空间不足/
  )
  await applyPlan(draft(groups, [], [], [['a', false]]), assert.fail, assert.fail)
})

test('临时库实测一次确认、自动标签和原有分类共存，重开后再次预览跳过已有归属', async (t) => {
  const fs = require('node:fs')
  const path = require('node:path')
  const { Library } = require('../main/library.cjs')
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'pichub-organize-'))
  const root = path.join(base, 'demo.pichub')
  let library = new Library(root)
  t.after(() => {
    library.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const old = library.folder({ name: '原始项目' })
  const target = library.folder({ name: '红纸', autoTags: ['红色', '原有标签'] })
  const paths = ['红纸_01.txt', '红纸_02.txt', '蓝天-1.txt', '蓝天-2.txt', '白云.txt'].map((filename) => {
    const p = path.join(base, filename)
    fs.writeFileSync(p, filename)
    return p
  })
  const { ids, errors } = await library.importPaths(paths, { tags: ['原有标签'], folders: [old.id] })
  assert.deepEqual(errors, [])
  const preview = () => {
    const { items, folders } = library.state()
    return draft(groupItems(selectedItems(items, ids), 'prefix'), folders)
  }
  const plan = preview()
  assert.equal(plan.changes.length, 4)
  assert.equal(plan.create.size, 1)
  assert.equal(library.state().folders.length, 2)
  assert.ok(library.state().items.every((i) => i.folders.length === 1))
  let batches = 0
  await applyPlan(
    plan,
    (action, opts) => {
      assert.equal(action, 'folder')
      return library.folder(opts)
    },
    (entries) => {
      batches++
      library.patchMany(entries)
    }
  )
  assert.equal(batches, 1)
  library.close()
  library = new Library(root)
  const created = library.state().folders.find((x) => x.name === '蓝天')
  assert.deepEqual(library.get(ids[0]).folders, [old.id, target.id])
  assert.deepEqual(library.get(ids[0]).tags, ['原有标签', '红色'])
  assert.deepEqual(library.get(ids[2]).folders, [old.id, created.id])
  assert.deepEqual(library.get(ids[4]).folders, [old.id])
  assert.equal(preview().changes.length, 0)
  assert.equal(preview().already, 4)
  assert.equal(preview().create.size, 0)
  assert.equal(fs.readFileSync(library.file(ids[1]), 'utf8'), '红纸_02.txt')
})
