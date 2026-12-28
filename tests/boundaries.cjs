// Exercise library changes and cancelled operations against a real, isolated desktop process.
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  assert = require('node:assert/strict')
const http = require('node:http')
const { _electron } = require('playwright')
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ph-boundary-')))
const home = path.join(dir, 'profile')
fs.mkdirSync(home)
const exe = process.env.PICHUB_EXECUTABLE
const failures = []
let app, page, server
const call = (...args) => page.evaluate((a) => window.hub.call(...a), args)
const state = () => call('state')
function expect(title, check) {
  console.log(check ? 'PASS' : 'FAIL', title)
  if (!check) failures.push(title)
}
async function heldDialog(args, files, during) {
  await app.evaluate(({ dialog }) => {
    globalThis.phResolve = undefined
    dialog.showOpenDialog = () =>
      new Promise((resolve) => {
        globalThis.phResolve = resolve
      })
  })
  const pending = call(...args).then(
    (value) => ({ value }),
    (e) => ({ message: e.message })
  )
  const deadline = Date.now() + 6000
  while (!(await app.evaluate(() => Boolean(globalThis.phResolve)))) {
    if (Date.now() > deadline) throw Error('No open dialog ' + args[0])
    await new Promise((r) => setTimeout(r, 10))
  }
  await during()
  await app.evaluate((_, files) => {
    globalThis.phResolve({ filePaths: files, canceled: false })
    delete globalThis.phResolve
  }, files)
  return pending
}
async function run() {
  app = await _electron.launch({
    executablePath: exe
      ? path.resolve(exe, /\.app$/.test(exe) ? 'Contents/MacOS/PICHUB' : '')
      : require('electron'),
    args: ['--user-data-dir=' + home, ...(exe ? [] : [path.resolve(__dirname, '..')])],
    env: { ...process.env, PICHUB_TEST_HOME: home, PICHUB_HIDDEN: '1' },
    timeout: 25000
  })
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), home)
  page = await app.firstWindow()
  await page.locator('#shell').waitFor({ timeout: 8000 })
  const src = path.join(dir, '客户 📷.txt')
  fs.writeFileSync(src, 'original')
  const first = (await state()).root
  const second = path.join(dir, 'next.pichub')
  const dest = path.join(dir, 'export')
  fs.mkdirSync(dest)
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ filePath, canceled: false })
  }, second)
  await call('newLibrary')
  assert.equal((await state()).root, second)
  const stale = await heldDialog(['pick', 'file', {}], [src], () => call('recent', first))
  expect('旧文件选择框不能把素材导入新库', !!stale.message && (await state()).items.length === 0)
  const backup = await heldDialog(['backup'], [dest], () => call('recent', second))
  expect('待确认的备份在切换库后停止，目标目录留空', !!backup.message && fs.readdirSync(dest).length === 0)
  const watched = path.join(dir, 'watch')
  fs.mkdirSync(watched)
  const preference = await heldDialog(['watch', true], [watched], () => call('recent', first))
  expect(
    '切换库后不能把原来的监测目录绑到当前库',
    !!preference.message && !(await state()).cfg.watchers?.[first]
  )
  await call('watch', false)
  const invalid = await call('config', { dup: 'bad', theme: 'invalid' }).then(
    () => false,
    () => true
  )
  expect('无效重复策略或主题不会覆盖设置', invalid && (await state()).cfg.dup === 'reuse')
  await call('config', { dup: 'reuse', theme: 'light' })
  const invalidPassword = await call('password', '', 'x').then(
    () => false,
    () => true
  )
  expect('主进程与界面同时校验最短密码', invalidPassword && !(await state()).cfg.hasLock)
  if (!invalidPassword) await call('password', 'x', '')
  await call('password', '', 'sample-pass')
  const afterLock = await heldDialog(['watch', true], [watched], () => call('lock'))
  assert.equal((await state()).locked, true)
  await call('unlock', 'sample-pass')
  expect('锁定后不再接受旧对话框写入', !!afterLock.message && !(await state()).cfg.watchers?.[first])
  await call('watch', false)
  const before = (await state()).items.length
  const pixel = await require('sharp')({
    create: { width: 32, height: 23, channels: 3, background: '#be620d' }
  })
    .png()
    .toBuffer()
  let reply
  const contacted = new Promise((resolve) => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'image/png' })
      res.write(pixel.subarray(0, 8))
      reply = () => res.end(pixel.subarray(8))
      resolve()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port + '/original.png'
  const pending = call('link', { urls: [url] })
  await Promise.race([
    contacted,
    pending.then(() => {
      throw Error('未发出网络请求')
    })
  ])
  await call('cancel')
  reply()
  const result = await pending
  expect(
    '取消最后一条下载后不入库，不报成功',
    result.cancelled === true && !result.ids.length && (await state()).items.length === before
  )
  const next = await call('bytes', {
    name: '中文 – مرحبا.txt',
    bytes: new TextEncoder().encode("O'Keefe"),
    tags: ['日常 🚲']
  })
  const item = (await state()).items.find((x) => x.id === next.id)
  expect(
    '取消不影响下一次保存，Unicode 名称和标签保留',
    item?.name === '中文 – مرحبا' && item.tags[0] === '日常 🚲'
  )
  if (process.platform === 'darwin') {
    await app.evaluate(({ BrowserWindow }) => {
      const w = BrowserWindow.getAllWindows()[0]
      globalThis.quickLookChecks = []
      w.previewFile = () => globalThis.quickLookChecks.push('opened')
      w.closeFilePreview = () => globalThis.quickLookChecks.push('closed')
    })
    await call('quickLook', item.id)
    await call('lock')
    await call('unlock', 'sample-pass')
    await call('quickLook', item.id)
    await call('recent', second)
    assert.deepEqual(await app.evaluate(() => globalThis.quickLookChecks), [
      'opened',
      'closed',
      'opened',
      'closed'
    ])
    console.log('PASS 锁定或切库时通知系统关闭 Quick Look（系统调用以替身记录）')
  }
  await call('recent', second)
  const status = await call('config', { bridge: true })
  assert.ok(status.ready, status.bridgeError)
  const { token } = JSON.parse(fs.readFileSync(path.join(home, 'settings.json'), 'utf8'))
  const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
  const endpoint = 'http://127.0.0.1:47831/v1/'
  const fromLibrary = async () => (await (await fetch(endpoint + 'library', { headers })).json()).libraryId
  const id = await fromLibrary()
  assert.ok(id)
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ filePaths: [path], canceled: false })
  }, watched)
  await call('watch', true)
  await call('recent', first)
  await call('recent', second)
  assert.equal(await fromLibrary(), id)
  assert.equal((await state()).cfg.watchers[second], watched)
  await call('recent', first)
  fs.renameSync(second, second + '.previous')
  await call('newLibrary')
  const staleSave = await fetch(endpoint + 'capture', {
    headers,
    method: 'POST',
    body: JSON.stringify({
      url: 'https://example.org/reference',
      name: 'reference',
      bookmark: true,
      libraryId: id
    })
  })
  expect(
    '同名同路径的新库拒收旧面板请求',
    staleSave.status === 409 && (await fromLibrary()) !== id && (await state()).items.length === 0
  )
  expect('同路径新库不继承其他库的监测目录', !(await state()).cfg.watchers[second])
  await call('config', { bridge: false })
  assert.deepEqual(failures, [])
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    server?.closeAllConnections()
    server?.close()
    if (app) await app.close().catch(() => {})
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
