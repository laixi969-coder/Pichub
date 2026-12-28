'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const sharp = require('sharp')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs')
const { Library } = require('../main/library.cjs')
const { run } = require('../main/extras.cjs')
const sample = require('../samples/PICHUB-筛选并加标签.json')

async function prepare(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pichub-extras-'))
  const library = new Library(path.join(root, 'catalog.pichub'))
  t.after(() => {
    library.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const files = []
  for (const [name, background] of [
    ['夏日饮品', 'red'],
    ['冬日风景', 'blue']
  ]) {
    const file = path.join(root, name + '.png')
    await sharp({ create: { width: 200, height: 100, channels: 3, background } })
      .png()
      .toFile(file)
    files.push(file)
  }
  const { ids, errors } = await library.importPaths(files)
  assert.deepEqual(errors, [])
  return { library, ids, fileFor: (...args) => library.file(...args) }
}
async function mock(t) {
  const calls = []
  const server = http.createServer(async (req, res) => {
    const body = []
    for await (const data of req) body.push(data)
    const q = body.length ? JSON.parse(Buffer.concat(body).toString()) : {}
    calls.push([req.url, q])
    const send = (data) => res.end(JSON.stringify(data))
    switch (req.url) {
      case '/api/tags':
        return send({ models: ['local', 'proxy', 'some:cloud'].map((name) => ({ name })) })
      case '/api/show':
        return send(
          q.model === 'proxy'
            ? { remote_host: 'https://example.invalid' }
            : { capabilities: ['vision', 'embedding'] }
        )
      case '/api/generate':
        return send({
          response: JSON.stringify({
            name: '样张',
            tags: ['红', '红', '暖色'],
            description: '红色背景',
            rating: 4
          })
        })
      case '/api/embed':
        return send({ embeddings: q.input.map((t) => (/饮品/.test(t) ? [0, 2] : [3, 0])) })
      default:
        res.writeHead(404)
        return send({ error: 'unexpected request' })
    }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return { calls, q: { address: 'http://localhost:' + server.address().port, model: 'local' } }
}

test('生成拼图后再以 PNG 独立入库，不改源件', async (t) => {
  const ctx = await prepare(t),
    { ids, library } = ctx
  const result = await run('collage', { ids, columns: 2, gap: 10, cellWidth: 120, cellHeight: 90 }, ctx)
  assert.deepEqual([result.width, result.height], [270, 110])
  const m = await sharp(result.bytes).metadata()
  assert.equal(m.format, 'png')
  assert.equal(m.width, 270)
  const src = path.join(path.dirname(library.root), '拼图.png')
  fs.writeFileSync(src, result.bytes)
  const added = await library.importPaths([src])
  assert.equal(added.ids.length, 1)
  assert.equal(library.state().items.length, 3)
  await assert.rejects(run('collage', { ids, token: 'unknown' }, ctx), /重新选择/)
  await assert.rejects(run('collage', { ids, cellWidth: 99999 }, ctx), /整数/)
})

test('声明式示例插件通过校验，未知动作、删除、脚本与路径字段被拒绝', async () => {
  const result = await run('plugin', sample)
  assert.deepEqual(result.actions, { addTags: ['高清', '待选'] })
  await assert.rejects(run('plugin', { ...sample, script: 'console.log(123)' }), /未知字段/)
  await assert.rejects(run('plugin', { ...sample, actions: { trashed: true } }), /未知字段/)
  await assert.rejects(run('plugin', { ...sample, filter: { path: '/' } }), /未知字段/)
  await assert.rejects(run('plugin', { ...sample, actions: { rating: 6 } }), /整数/)
})
test('本机 Ollama 接口模拟，模型建议需调用方确认，向量检索按已有文字排序并复用缓存', async (t) => {
  const ctx = await prepare(t),
    { calls, q } = await mock(t)
  assert.deepEqual(await run('models', q, ctx), ['local', 'proxy'])
  const original = ctx.library.get(ctx.ids[0])
  const response = await run('suggest', { ...q, id: original.id }, ctx)
  assert.deepEqual(response.tags, ['红', '暖色'])
  assert.equal(response.note, '红色背景')
  const image = calls.find(([k]) => k === '/api/generate')[1].images[0]
  assert.equal((await sharp(Buffer.from(image, 'base64')).metadata()).format, 'jpeg')
  assert.deepEqual(ctx.library.get(original.id), original)
  const params = { ...q, text: '饮品', ids: ctx.ids.slice().reverse() }
  const first = await run('rank', params, ctx)
  assert.equal(first[0].id, original.id)
  assert.equal(first[0].score, 1)
  assert.equal(first[1].score, 0)
  assert.deepEqual(await run('rank', params, ctx), first)
  assert.equal(calls.filter(([k]) => k === '/api/embed').length, 1)
  ctx.library.patch([ctx.ids[1]], { note: '饮品' })
  assert.equal((await run('rank', params, ctx))[1].score, 1)
  assert.equal(calls.filter(([k]) => k === '/api/embed').length, 2)
})
test('拒绝外部服务和本机代理的远端模型，验证前不发送图片或文字', async (t) => {
  const { calls, q } = await mock(t)
  for (const address of [
    'https://example.com',
    'http://127.0.0.1@outside.invalid',
    'http://127.0.0.1:11434/proxy'
  ]) {
    await assert.rejects(run('models', { address }), /只能连接本机/)
  }
  for (const model of ['proxy', 'some:cloud', 'not-installed']) {
    await assert.rejects(run('suggest', { ...q, model }, {}), /远程|本地/)
  }
  assert.ok(calls.every(([url]) => ['/api/tags', '/api/show'].includes(url)))
})

test('模型验证期间锁定或切库，停止发送素材与备注', async (t) => {
  const ctx = await prepare(t),
    { calls, q } = await mock(t)
  ctx.ensureCurrent = () => {
    throw Error('已切库')
  }
  await assert.rejects(run('suggest', { ...q, id: ctx.ids[0] }, ctx), /已切库/)
  await assert.rejects(run('rank', { ...q, text: '找图', ids: ctx.ids }, ctx), /已切库/)
  assert.ok(calls.every(([url]) => ['/api/tags', '/api/show'].includes(url)))
})
