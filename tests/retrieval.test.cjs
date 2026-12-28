const { test } = require('node:test')
const assert = require('node:assert/strict')
const { namesFor, resultList, sourceHost, pathMatches, cleanRules } = require('../src/filter.js')

const folders = [
  { id: 'p', name: '品牌 １２' },
  { id: 'a', parentId: 'p', name: '首屏' },
  { id: 'b', name: '首屏' }
]
const names = namesFor(folders)
const item = (id, o = {}) => ({
  id,
  name: '花卉',
  added: 1,
  url: 'https://www.example.org./post',
  tags: [],
  folders: [],
  annotations: [],
  colors: [],
  ...o
})
const items = [
  item('1', { folders: ['a', 'b'], shortlisted: true }),
  item('2', { folders: ['b'] }),
  item('3', { reviewed: true }),
  item('4', { trashed: true, shortlisted: true }),
  item('5', { tags: ['插画'] })
]
const search = (scope, rules = {}, smart = []) =>
  resultList({ items, folders, prefs: { smart } }, scope, '', rules, 'added', false, names).map((i) => i.id)

test('旧库未标记的素材进入待整理，完成后仍能从未分类找回，已删除项不出现在候选集', () => {
  assert.deepEqual(search(['inbox']), ['5'])
  assert.deepEqual(search(['unfiled']), ['3', '5'])
  assert.deepEqual(search(['shortlist']), ['1'])
  assert.deepEqual(search(['trash']), ['4'])
})

test('同名目录可按父级和全半角路径交叉查找，同一份素材在两条路径下都可见', () => {
  assert.equal(pathMatches(names.get('a'), '首屏 12'), true)
  assert.equal(pathMatches(names.get('b'), '首屏 12'), false)
  assert.deepEqual(search(['folder', 'p']), ['1'])
  assert.deepEqual(search(['folder', 'b']), ['1', '2'])
  assert.deepEqual(search(['all']), ['1', '2', '3', '5'])
})

test('智能文件夹重放当前范围、文本和条件，父规则失效时不放大到全库', () => {
  const smart = [
    { id: 'base', scope: ['folder', 'p'], query: '花卉', rules: { source: 'example.org' } },
    { id: 'saved', scope: ['smart', 'base'], rules: {} }
  ]
  assert.deepEqual(search(['smart', 'saved'], {}, smart), ['1'])
  assert.deepEqual(search(['smart', 'saved'], {}, smart.slice(1)), [])
  smart[0].scope = ['smart', 'saved']
  assert.deepEqual(search(['smart', 'saved'], {}, smart), [])
})

test('站点归并忽略 www、端口和结尾的点，清空最后一个颜色条件也清掉容差', () => {
  assert.equal(sourceHost(' https://www.Example.org.:443/foo?x=2 '), 'example.org')
  assert.equal(sourceHost('file:///tmp/photo.jpg'), '')
  assert.deepEqual(cleanRules({ any: true, tolerance: 70 }), {})
})
