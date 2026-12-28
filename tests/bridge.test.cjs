const { test } = require('node:test')
const assert = require('node:assert/strict')
const { randomBytes } = require('node:crypto')
const sharp = require('sharp')
const { startBridge } = require('../main/bridge.cjs')

async function setup(t, overrides = {}) {
  const token = randomBytes(32).toString('hex')
  const written = []
  const bridge = await startBridge({
    port: 0,
    token,
    state: async () => ({
      name: '项目',
      items: [
        {
          id: 'a',
          name: '海报-A',
          ext: 'png',
          added: 3,
          folders: ['f'],
          tags: ['蓝'],
          note: '个人备注',
          url: 'https://private.invalid',
          path: '/private/source',
          meta: { secret: true }
        },
        { id: 'b', name: '海报-B', ext: 'jpg', added: 2, folders: [], tags: ['蓝'] },
        { id: 'c', name: '海报-C', ext: 'gif', added: 1, folders: ['f'], tags: ['红'] },
        { id: 'd', name: '回收站', ext: 'png', folders: ['f'], tags: ['蓝'], trashed: true }
      ],
      folders: [{ id: 'f', name: '图片', parentId: null, autoTags: ['项目代号'] }]
    }),
    save: async (item) => {
      written.push(item)
      return { id: 'saved' }
    },
    ...overrides
  })
  t.after(() => bridge.close())
  const request = (route, data, headers) =>
    fetch('http://127.0.0.1:' + bridge.port + route, {
      method: data ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...headers },
      body: data ? JSON.stringify(data) : undefined
    })
  return { request, written, bridge }
}

test('Bridge exposes folder names only to paired clients, then closes the socket', async (t) => {
  const { request, written, bridge } = await setup(t)
  const get = (headers) => request('/v1/library', null, headers)
  assert.equal((await get({ authorization: '' })).status, 401)
  assert.equal((await get({ authorization: 'Bearer ' + 'a'.repeat(64) })).status, 401)
  assert.equal((await get({ origin: 'https://outside.invalid' })).status, 403)
  assert.equal((await get({ origin: 'null' })).status, 403)
  assert.equal((await request('/v1/files')).status, 404)
  const read = await get({ origin: 'moz-extension://aaaa-bbbb-cccc' })
  assert.deepEqual(await read.json(), { name: '项目', folders: [{ id: 'f', name: '图片', parentId: null }] })
  assert.equal(written.length, 0)
  await bridge.close()
  await assert.rejects(get())
})

test('Authenticated queries combine filters, paginate deterministically and omit private fields', async (t) => {
  const { request } = await setup(t)
  const url = '/v1/items?q=' + encodeURIComponent('海报') + '&folder=f&tag=' + encodeURIComponent('蓝')
  assert.equal((await request(url, null, { authorization: '' })).status, 401)
  assert.deepEqual(await (await request(url)).json(), {
    page: 1,
    limit: 30,
    total: 1,
    items: [{ id: 'a', name: '海报-A', ext: 'png', folders: ['f'], tags: ['蓝'] }]
  })
  const b = await (await request('/v1/items?page=2&limit=1')).json()
  assert.deepEqual([b.items[0].id, b.total], ['b', 3])
  assert.equal((await (await request('/v1/items?q=private')).json()).total, 0)
  for (const bad of ['limit=101', 'page=0', 'limit=-1', 'q=a&q=b', 'raw=1']) {
    assert.equal((await request('/v1/items?' + bad)).status, 400)
  }
})

test('Capture validates source, media, tag and folder before writing any bytes', async (t) => {
  const { request, written } = await setup(t)
  const base = { name: '测试', url: 'https://example.org/ref', bookmark: true }
  const send = (data) => request('/v1/capture', { ...base, ...data })
  for (const invalid of [
    { url: 'file:///private/secrets' },
    { url: 'javascript:alert(1)' },
    { url: 'https://foo:password@example.org' },
    { url: 'http://test.invalid/\nUnwanted=1' },
    { folderId: 'missing' },
    { tags: [{ bad: 1 }] },
    { note: 'x'.repeat(4096) },
    { bookmark: false, path: '/private/any' },
    { bookmark: false, dataUrl: 'data:image/png;base64,YWJj' },
    { bookmark: false, dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' }
  ])
    assert.ok((await send(invalid)).status >= 400)
  assert.equal(written.length, 0)
  const bookmark = await send({ folderId: 'f', tags: ['红', ' 红 ', '蓝'] })
  assert.equal(bookmark.status, 201)
  assert.deepEqual(written[0].tags, ['红', '蓝'])
  assert.equal(written[0].name, '测试.url')
  assert.match(written[0].bytes.toString(), /URL=https:\/\/example.org\/ref/)
  const png = await sharp({ create: { width: 18, height: 12, channels: 4, background: '#bece20' } })
    .png()
    .toBuffer()
  const dataUrl = 'data:image/png;base64,' + png.toString('base64')
  assert.equal((await send({ bookmark: false, dataUrl: dataUrl.replace('/png', '/jpeg') })).status, 415)
  const stored = await send({ name: '../source.exe', bookmark: false, dataUrl })
  assert.equal(stored.status, 201)
  assert.deepEqual(await stored.json(), { id: 'saved' })
  assert.deepEqual(written[1].bytes, png)
  assert.ok(written[1].name.endsWith('.png') && !written[1].name.includes('/'))
})

test('A switched library rejects stale browser captures even when both names are identical', async (t) => {
  const { request, written } = await setup(t)
  const response = await request('/v1/capture', {
    url: 'https://example.com',
    bookmark: true,
    libraryId: 'another-library'
  })
  assert.equal(response.status, 409)
  assert.deepEqual(written, [])
})

test('Incomplete PNGs with valid headers do not produce a successful capture', async (t) => {
  const { request, written } = await setup(t)
  const png = await sharp({ create: { width: 64, height: 64, channels: 4, background: '#aabbcc' } })
    .png()
    .toBuffer()
  const bytes = png.subarray(0, Math.floor(png.length / 2))
  assert.equal((await sharp(bytes).metadata()).width, 64)
  const response = await request('/v1/capture', {
    url: 'https://example.org',
    dataUrl: 'data:image/png;base64,' + bytes.toString('base64')
  })
  assert.equal(response.status, 415)
  assert.equal(written.length, 0)
})

test('A parent folder renamed between target selection and capture requires renewed confirmation', async (t) => {
  const roots = [
    { id: 'p', name: '客户二' },
    { id: 'f', name: '参考', parentId: 'p' }
  ]
  const { request, written } = await setup(t, { state: async () => ({ libraryId: 'current', folders: roots }) })
  const body = { url: 'https://example.org', libraryId: 'current', bookmark: true, folderId: 'f' }
  const stale = await request('/v1/capture', { ...body, folderPath: '客户一 / 参考' })
  assert.equal(stale.status, 409)
  assert.equal(written.length, 0)
  assert.equal((await request('/v1/capture', { ...body, folderPath: '客户二 / 参考' })).status, 201)
  assert.equal(written.length, 1)
})

test('Queued captures can recheck connection and folder lineage immediately before saving', async (t) => {
  const folders = [
    { id: 'p', name: '客户一' },
    { id: 'f', name: '参考', parentId: 'p' }
  ]
  const { request } = await setup(t, {
    state: async () => ({ libraryId: 'current', folders }),
    save: async (input, id, active, sameFolder) => {
      assert.equal(id, 'current')
      assert.ok(active())
      const current = new Map(folders.map((f) => [f.id, f]))
      assert.ok(sameFolder(current))
      current.set('p', { id: 'p', name: '新客户' })
      if (!sameFolder(current)) return { changed: true }
      return { id: 'wrong' }
    }
  })
  assert.equal(
    (await request('/v1/capture', { url: 'https://example.org', bookmark: true, folderId: 'f' })).status,
    409
  )
})

test('Concurrent copies and retries of one logical submission save once, intentional new submissions save separately', async (t) => {
  const { request, written } = await setup(t)
  const body = { url: 'https://example.org', bookmark: true, captureId: 'request-1' }
  const send = (extra) => request('/v1/capture', { ...body, ...extra })
  const results = await Promise.all([send(), send(), send()])
  for (const response of results) assert.deepEqual(await response.json(), { id: 'saved' })
  assert.equal(written.length, 1)
  assert.deepEqual(await (await send()).json(), { id: 'saved' })
  assert.equal(written.length, 1)
  assert.equal((await send({ tags: ['changed'] })).status, 422)
  assert.equal(written.length, 1)
  assert.equal((await send({ captureId: 'request-2' })).status, 201)
  assert.equal(written.length, 2)
})

test('Skipped duplicates are not successful new items and failed attempts do not poison retries', async (t) => {
  let calls = 0
  const { request } = await setup(t, {
    save: async () => {
      if (++calls === 1) throw Error('temporary')
      return { skipped: true }
    }
  })
  const send = () => request('/v1/capture', { url: 'https://example.org', bookmark: true, captureId: 'retry' })
  assert.equal((await send()).status, 500)
  const response = await send()
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { skipped: true })
  assert.equal(calls, 2)
})

test('Closing a bridge invalidates queued writes before they reach storage', async (t) => {
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers(),
    completed = Promise.withResolvers()
  const { bridge, request } = await setup(t, {
    save: async (input, id, active) => {
      started.resolve()
      await resume.promise
      const allowed = active()
      completed.resolve(allowed)
      return { closed: !allowed }
    }
  })
  const submission = request('/v1/capture', { url: 'https://example.com', bookmark: true }).catch(() => null)
  await started.promise
  await bridge.close()
  resume.resolve()
  assert.equal(await completed.promise, false)
  await submission
})

test('Capture receipts are scoped to each library even for identical item and request IDs', async (t) => {
  let libraryId = 'first'
  const { request, written } = await setup(t, { state: async () => ({ libraryId, folders: [] }) })
  const send = () =>
    request('/v1/capture', { url: 'https://example.org', bookmark: true, captureId: 'same-id', libraryId })
  for (const target of ['first', 'second', 'first']) {
    libraryId = target
    assert.equal((await send()).status, 201)
  }
  assert.equal(written.length, 2)
})

test('Large item metadata is only requested for explicit item searches', async (t) => {
  let reads = 0
  const { request } = await setup(t, {
    state: async (kind) => {
      const data = { name: '测试库', libraryId: 'a', folders: [] }
      if (kind === 'items') {
        data.items = []
        reads++
      }
      return data
    }
  })
  assert.equal((await request('/v1/library')).status, 200)
  assert.equal((await request('/v1/capture', { url: 'https://example.org', bookmark: true })).status, 201)
  assert.equal(reads, 0)
  assert.equal((await request('/v1/items?q=abc')).status, 200)
  assert.equal(reads, 1)
})

test('12,001 records paginate through page 400 without gaps, duplicate IDs or private data', async (t) => {
  // Equal timestamps span both sides of page 400. Newer groups sort before lower IDs.
  const total = 12001
  const catalog = Array.from({ length: total }, (_, index) => {
    const group = 200 - Math.floor(index / 67)
    return {
      id: group + '-' + String(index % 67).padStart(2, '0'),
      name: '样本 ' + index,
      ext: 'png',
      tags: ['视觉'],
      folders: ['f']
    }
  })
  const items = catalog
    .map((item, index) => ({
      ...item,
      added: 1700000000000 - Math.floor(index / 67),
      url: 'https://example.invalid/private',
      note: '内部备注',
      path: '/private/original',
      meta: { body: '内部正文' }
    }))
    .reverse()
  items.push({ ...items[0], id: 'removed', added: 1800000000000, trashed: true })
  const { request } = await setup(t, { state: async () => ({ items }) })
  const ids = new Set()
  for (let page = 1; page <= 402; page++) {
    const response = await request('/v1/items?page=' + page)
    assert.equal(response.status, 200)
    const result = await response.json()
    const start = (page - 1) * 30
    assert.deepEqual(result, { page, limit: 30, total, items: catalog.slice(start, start + 30) })
    for (const { id } of result.items) ids.add(id)
  }
  assert.equal(ids.size, total)
})
