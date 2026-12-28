const test = require('node:test')
const assert = require('node:assert/strict')
const { match, resultList } = require('../src/filter.js')

const make = (extra = {}) => ({
  id: 'asset',
  tags: [],
  folders: [],
  added: new Date(2026, 0, 15, 12).getTime(),
  ...extra
})

test('任一匹配不能把一个数值区间拆成两项独立条件', () => {
  for (const key of ['width', 'height', 'duration', 'bpm', 'iso', 'size']) {
    const sample = (n) => make({ [key]: key === 'size' ? n * 1048576 : n, meta: { [key]: n } })
    const rule = { any: true, [key]: 10, [key + 'Max']: 20, pin: true }
    assert.deepEqual(
      [5, 10, 15, 20, 25].filter((n) => match(sample(n), rule)),
      [10, 15, 20],
      key
    )
    assert.equal(match({ ...sample(5), pinned: true }, rule), true)
  }
})

test('任一匹配以整个本地日期范围为一个条件，在废纸篓筛选时也不扩大删除范围', () => {
  const items = [1, 2, 3].map((day) =>
    make({ id: String(day), trashed: true, added: new Date(2026, 0, day, 23, 59, 59, 999).getTime() })
  )
  const state = { items, prefs: {}, folders: [] }
  const shown = resultList(
    state,
    ['trash'],
    '',
    { any: true, after: '2026-01-02', until: '2026-01-02' },
    'added',
    false,
    new Map()
  )
  assert.deepEqual(
    shown.map((i) => i.id),
    ['2']
  )
})

test('任一和全部模式对多标签筛选的含义一致', () => {
  const item = make({ tags: ['海报'] })
  assert.equal(match(item, { any: true, tag: '海报, 春季' }), true)
  assert.equal(match(item, { tag: '海报, 春季' }), false)
  assert.equal(match(item, { tag: '海报, 春季', pin: true, any: true }), true)
})
