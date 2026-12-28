// Isolated desktop behavior checks. Only the OS file picker is automated at its boundary.
const { _electron } = require('playwright')
const path = require('node:path'),
  os = require('node:os'),
  fs = require('node:fs')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ph-behavior-')))
const folder = (name) => {
  const p = path.join(temp, name)
  fs.mkdirSync(p)
  return p
}
const home = folder('home'),
  input = folder('input'),
  output = folder('export')
const packaged = process.env.PICHUB_EXECUTABLE
const executablePath = packaged
  ? path.resolve(packaged, /[.]app\/?$/.test(packaged) ? 'Contents/MacOS/PICHUB' : '')
  : require('electron')
let app, page
const failures = []
const call = (...args) => page.evaluate((args) => window.hub.call(...args), args)
const state = () => call('state')
const $ = (selector) => page.locator(selector)
const btn = (name) => page.getByRole('button', { name, exact: true })
const dialogPaths = (files) =>
  app.evaluate(({ dialog }, files) => {
    dialog.showOpenDialog = async () => ({ filePaths: files, canceled: false })
  }, files)
async function launch() {
  app = await _electron.launch({
    executablePath,
    args: [
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--user-data-dir=' + home,
      ...(packaged ? [] : [path.resolve(__dirname, '..')])
    ],
    env: {
      ...process.env,
      PICHUB_HIDDEN: process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true' ? '' : '1',
      PICHUB_TEST_HOME: home
    },
    timeout: 20000
  })
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), !!packaged)
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), home)
  page = await app.firstWindow()
  page.setDefaultTimeout(5500)
  if (process.env.PICHUB_SMALL)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1024, 720))
  page.on('pageerror', (e) => {
    failures.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 180))
  })
  await page.locator('#shell,.unlock input').first().waitFor()
}
async function shot(name) {
  if (!process.env.PICHUB_SHOTS) return
  const dir = process.env.PICHUB_SHOTS
  fs.mkdirSync(dir, { recursive: true })
  await page.waitForTimeout(180)
  const data = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString('base64')
  )
  await sharp(Buffer.from(data, 'base64'))
    .resize({ width: 1150, withoutEnlargement: true })
    .png()
    .toFile(path.join(dir, name + '.png'))
}
const count = async (n) =>
  page.waitForFunction((n) => Number(document.querySelector('.count')?.textContent) === n, n)
const ready = async () => page.waitForFunction(() => !document.querySelector('.dialog,.progress'))
async function check() {
  const colors = [
    '#ef9869',
    '#485d75',
    '#485bb9',
    '#588982',
    '#e5b675',
    '#27463d',
    '#866080',
    '#182230',
    '#bb5239',
    '#d5dc72',
    '#34516e',
    '#8971c2'
  ]
  const files = []
  for (let i = 0; i < colors.length; i++) {
    const w = [660, 570, 390, 540][i % 4],
      h = [450, 420, 466, 540][i % 4]
    const src =
      '<svg width="' +
      w +
      '" height="' +
      h +
      '" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="' +
      colors[i] +
      '"/><circle cx="' +
      (140 + i * 18) +
      '" cy="' +
      (190 - i * 6) +
      '" r="76" fill="#ffdb9f"/><path d="M0 290 Q170 ' +
      (190 - i * 8) +
      ' 400 280T800 200V600H0" fill="' +
      colors[(i + 1) % 12] +
      '"/><path d="M0 330 Q240 ' +
      (540 - i * 23) +
      ' 460 330 T800 300V600H0" fill="' +
      colors[(i + 5) % 12] +
      '"/></svg>'
    const f = path.join(
      input,
      ['月落', '海风', '极光', '长岛', '黄昏', '竹海', '紫藤', '日暮', '红沙', '初夏', '远山', '海岸'][i] +
        '.png'
    )
    await sharp(Buffer.from(src)).png().toFile(f)
    files.push(f)
  }
  if (process.env.PICHUB_EXTENDED) return workflows()
  await launch()
  await count(0)
  await shot('welcome')
  assert.equal((await state()).bridgeReady, false)
  await btn('新建文件夹').first().click()
  await page.getByPlaceholder('文件夹名称').fill('风景')
  await page.getByPlaceholder('用逗号分隔，例如 海报, 插画').fill('灵感')
  await btn('保存').click()
  await $('h1').filter({ hasText: '风景' }).waitFor()
  await dialogPaths(files)
  await btn('导入').click()
  await count(12)
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.media-thumb img')].every((im) => im.naturalWidth > 0)
  )
  let lib = await state()
  assert.ok(
    lib.items.every(
      (i) => i.tags.includes('灵感') && i.folders[0] === lib.folders[0].id && i.thumb && i.colors.length
    )
  )
  const target = lib.items.find((i) => i.name === '极光')
  const tile = $('[data-card="' + target.id + '"]')
  // Narrow windows render only part of the grid. Search the scrollable area like a user.
  async function pickTarget() {
    if (!(await tile.count())) {
      const grid = $('.grid-viewport')
      await grid.evaluate((el) => (el.scrollTop = 0))
      for (let step = 0; step < 14 && !(await tile.count()); step++) {
        await grid.evaluate(
          (el) =>
            new Promise((done) => {
              el.scrollBy(0, el.clientHeight * 0.6)
              requestAnimationFrame(() => requestAnimationFrame(done))
            })
        )
      }
    }
    await tile.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await tile.click()
  }
  const disk = await call('path', target.id)
  assert.notEqual(disk, files[2])
  assert.ok(fs.readFileSync(files[2]).equals(fs.readFileSync(disk)))
  await pickTarget()
  await page.keyboard.press('5')
  await tile.locator('small').waitFor()
  // Screenshot housekeeping only. A disappearing status message must not delay the next action.
  if (process.env.PICHUB_SHOTS) await page.evaluate(() => document.querySelector('.toast')?.click())
  await shot('library')
  console.log('01 Imported files, verified originals, thumbnail colors, folders, automatic tags, rating')
  await tile.dblclick()
  await page.waitForFunction(() => document.querySelector('.phv-plane img')?.naturalWidth > 0)
  await shot('preview')
  await page.keyboard.press('Escape')
  await $('.phv-shell').waitFor({ state: 'hidden' })
  await page.keyboard.press('F2')
  await $('.dialog-rename input').fill('极光山谷')
  await btn('重命名').click()
  await tile.getByText('极光山谷').waitFor()
  await $('.search input').fill('极光 灵感')
  await count(1)
  await btn('清除搜索').click()
  await count(12)
  await btn('条件筛选').click()
  await $('.dialog-filter select').filter({ hasText: '未评分' }).selectOption('5')
  await shot('filter')
  await btn('应用筛选').click()
  await count(1)
  await btn('保存为智能文件夹').click()
  await $('.dialog-smart input').first().fill('五星')
  await btn('保存规则').click()
  await $('h1').filter({ hasText: '五星' }).waitFor()
  await count(1)
  await $('.navrow[title="全部素材"]').click()
  await count(12)
  for (const name of ['瀑布流', '自适应', '列表', '网格']) {
    await btn(name).click()
    assert.equal(await $('.statusline button.on').getAttribute('title'), name)
    assert.equal(await $('.grid-viewport').evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
  }
  console.log('02 Preview, rename, full-text lookup, saved smart folder and four views')
  await pickTarget()
  const other = $('[data-card]:not([data-card="' + target.id + '"])').first()
  await other.click({ modifiers: ['Shift'] })
  assert.ok((await $('.asset-tile.selected').count()) >= 2)
  await $('.selection-tools').getByText('标签').click()
  await $('.dialog-bulkTags input').fill('待处理,设计')
  await btn('添加').click()
  await ready()
  assert.ok((await state()).items.filter((i) => i.tags.includes('设计')).length >= 2)
  await btn('更多功能').click()
  await page.getByRole('menuitem', { name: '撤销上次修改' }).click()
  await page.waitForFunction(() => !document.querySelector('.navrow[title="设计"]'))
  assert.equal(
    (await state()).items.some((i) => i.tags.includes('设计')),
    false
  )
  await pickTarget()
  await $('.selection-tools [title="移入废纸篓"]').click()
  await count(11)
  await $('.navrow[title="废纸篓"]').click()
  await count(1)
  await pickTarget()
  await btn('还原').click()
  await count(0)
  await $('.navrow[title="全部素材"]').click()
  await count(12)
  await call('import', [files[2]], { duplicate: 'copy' })
  await count(13)
  await btn('更多功能').click()
  await page.getByRole('menuitem', { name: '查找相同或相似项' }).click()
  await btn('开始扫描').click()
  await $('.duplicate').first().waitFor()
  await shot('duplicates')
  await page.keyboard.press('Escape')
  console.log('03 Multiple selection, tagging, undo, trash restore and worker duplicate detection')
  await pickTarget()
  await dialogPaths([output])
  await $('.selection-tools').getByText('导出').click()
  await $('.dialog-export select').first().selectOption('convert')
  await $('.dialog-export select').nth(1).selectOption('webp')
  await $('.dialog-export input[type=number]').first().fill('120')
  await $('.dialog-export footer .primary').click()
  await ready()
  const exported = fs.readdirSync(output).find((n) => n.endsWith('.webp'))
  assert.ok(exported)
  assert.equal((await sharp(fs.readFileSync(path.join(output, exported))).metadata()).width, 120)
  const backup = await call('backup', null, { dest: output })
  assert.ok(fs.existsSync(path.join(backup, 'catalog.sqlite')))
  const before = await state()
  await dialogPaths([backup])
  await call('openLibrary')
  assert.equal((await state()).items.length, 13)
  assert.notEqual((await state()).root, before.root)
  await call('recent', before.root)
  assert.equal((await state()).root, before.root)
  await btn('偏好设置').click()
  await $('.dialog-settings select').first().selectOption('dark')
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark')
  await shot('settings')
  await page.keyboard.press('Escape')
  await pickTarget()
  await shot('dark')
  await call('reference', target.id)
  const ref = await app
    .waitForEvent('window', { predicate: (w) => w !== page, timeout: 1200 })
    .catch(() => app.windows().find((w) => w !== page))
  await ref.locator('.phv-shell').waitFor({ timeout: 5000 })
  await ref.evaluate(() => window.hub.call('window', 'close')).catch(() => {})
  console.log('04 WebP dimensions, backup and reopen, library switch, settings and reference window')
  await call('password', '', 'temporary-pass')
  await call('lock')
  await $('.unlock input').waitFor()
  assert.deepEqual((await state()).items, [])
  await app.close()
  await launch()
  await $('.unlock input').waitFor()
  await $('.unlock input').fill('bad')
  await btn('解锁').click()
  await $('.unlock p').waitFor()
  await $('.unlock input').fill('temporary-pass')
  await btn('解锁').click()
  await count(13)
  const after = await state()
  assert.equal(after.root, before.root)
  const res = after.items.find((i) => i.id === target.id)
  assert.equal(res.name, '极光山谷')
  assert.equal(res.rating, 5)
  assert.equal(after.prefs.smart[0].name, '五星')
  assert.equal(after.cfg.theme, 'dark')
  assert.deepEqual(failures, [])
  console.log('05 Restart, lock, invalid and valid password and persistence verified')
}
async function workflows() {
  await launch()
  await count(0)
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.setAttribute('type', 'file')
    document.body.appendChild(input)
  })
  await $('input[type=file]').setInputFiles(path.join(input, '极光.png'))
  await page.evaluate(() => {
    const files = document.querySelector('input[type=file]').files
    const dataTransfer = new DataTransfer()
    for (const file of files) dataTransfer.items.add(file)
    document
      .querySelector('#shell')
      .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
  })
  await count(1)
  const item = (await state()).items[0]
  assert.equal(item.name, '极光')
  const file = await call('path', item.id)
  const original = fs.readFileSync(file)
  await dialogPaths([path.join(input, '海风.png')])
  await $('[data-card]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '自定义封面…' }).click()
  await page.waitForFunction(() => document.querySelector('.toast')?.textContent.includes('更新封面'))
  const thumb = await page.evaluate(async () =>
    Array.from(
      new Uint8Array(await (await fetch(document.querySelector('.media-thumb img').src)).arrayBuffer())
    )
  )
  const info = await sharp(Buffer.from(thumb)).metadata()
  assert.ok(info.width > info.height)
  assert.ok(original.equals(fs.readFileSync(file)))
  console.log('06 Real Electron file drop, context menu cover, verified source bytes')
  await btn('更多导入方式').click()
  await page.getByRole('menuitem', { name: '新建文本笔记' }).click()
  await $('.dialog-note input').first().fill('创作清单')
  await $('.dialog-note textarea').fill('今天要做一套海报')
  await btn('保存到库').click()
  await count(2)
  await $('.search input').fill('一套海报')
  await count(1)
  await btn('清除搜索').click()
  await count(2)
  const text = $('[title="创作清单.txt"]')
  await text.dblclick()
  await page.waitForFunction(() => document.querySelector('.phv-document textarea')?.value.includes('海报'))
  await $('.phv-document textarea').fill('今天要做两套海报')
  await $('.phv-document [aria-label="保存为新文件"]').click()
  await count(3)
  await btn('返回列表 (Esc)').click()
  await $('.phv-document').waitFor({ state: 'hidden' })
  await btn('更多导入方式').click()
  await page.getByRole('menuitem', { name: '收藏网址或图片链接' }).click()
  await $('.dialog-link textarea').fill('https://example.org/news\nhttps://example.org/mock')
  await btn('保存到库').click()
  await count(5)
  await $('[title="极光.png"]').click()
  await page.keyboard.press('g')
  await btn('新建动作').click()
  await $('.dialog-action input').first().fill('项目')
  await $('.dialog-action input').nth(1).fill('b')
  await $('.dialog-action input').nth(2).fill('产品')
  await btn('保存动作').click()
  await ready()
  await page.keyboard.press('b')
  await $('.navrow[title="产品"]').waitFor()
  console.log('07 Text copy, bookmarks, action shortcut and tagging')
  await page.keyboard.press('F5')
  await $('.phv-slides').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await $('.phv-slides').waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await $('.phv-shell').waitFor({ state: 'hidden' })
  const pdf = path.join(input, 'sample.pdf')
  const data = await app.evaluate(async ({ BrowserWindow }) =>
    (await BrowserWindow.getAllWindows()[0].webContents.printToPDF({ printBackground: true })).toString(
      'base64'
    )
  )
  fs.writeFileSync(pdf, Buffer.from(data, 'base64'))
  const pdfRes = await call('import', [pdf])
  assert.deepEqual(pdfRes.errors, [])
  await $('[title="sample.pdf"]').dblclick()
  await $('.phv-pdf').waitFor()
  await page.waitForTimeout(1300)
  await shot('pdf')
  await page.keyboard.press('Escape')
  await $('.phv-shell').waitFor({ state: 'hidden' })
  console.log('08 Presentation, switching and PDF preview frame')
  const inbox = folder('inbox')
  await dialogPaths([inbox])
  await call('watch', true)
  fs.copyFileSync(path.join(input, '长岛.png'), path.join(inbox, '长岛.png'))
  await page.waitForFunction(() => !!document.querySelector('[title="长岛.png"]'), null, { timeout: 13000 })
  await call('watch', false)
  assert.equal((await state()).items.filter((i) => i.name === '长岛').length, 1)
  const root = (await state()).root
  const target = path.join(temp, '第二个库.pichub')
  await app.evaluate(({ dialog }, f) => {
    dialog.showSaveDialog = async () => ({ filePath: f, canceled: false })
  }, target)
  await call('newLibrary')
  await count(0)
  assert.equal((await state()).root, target)
  await call('recent', root)
  await count(7)
  assert.deepEqual(failures, [])
  console.log('09 Watched directory, new library, recent and recovery')
  await $('.search input').fill('pichub://item/' + item.id)
  await page.locator('[data-card="' + item.id + '"].selected').waitFor()
  await page.locator('.navrow[title="无标签"]').click()
  await app.evaluate(
    ({ app }, id) => app.emit('open-url', { preventDefault() {} }, 'pichub://item/' + id),
    item.id
  )
  await page.locator('[data-card="' + item.id + '"].selected').waitFor()
  await btn('更多功能').click()
  await page.getByRole('menuitem', { name: '以图找图…' }).click()
  await $('.vs-results button').first().waitFor()
  await dialogPaths([path.join(input, '长岛.png')])
  await btn('选取参考图').click()
  await $('.vs-results button[title="定位 长岛"]').waitFor()
  assert.equal(await $('.vs-results button').first().getAttribute('title'), '定位 长岛')
  await $('.vs-results button').first().click()
  await $('[title="长岛.png"].selected').waitFor()
  const added = await Promise.all(['月落', '海风'].map((n) => call('import', [path.join(input, n + '.png')])))
  assert.ok(added.every((a) => a.ids.length === 1 && a.errors.length === 0))
  await count(9)
  const lost = path.join(input, 'later.png')
  await dialogPaths([path.join(input, '初夏.png'), lost])
  await btn('导入').click()
  await $('.dialog-errors').waitFor()
  fs.copyFileSync(path.join(input, '竹海.png'), lost)
  await btn('重试失败项').click()
  await count(11)
  assert.deepEqual(failures, [])
  console.log('10 Deep links, local image ranking, concurrent imports, mixed results and retry')
  const jpg = await sharp({ create: { width: 30, height: 18, channels: 3, background: '#999988' } })
    .jpeg()
    .toBuffer()
  const keyword = Buffer.from('landscape')
  const block = Buffer.concat([Buffer.from([0x1c, 2, 25, 0, keyword.length]), keyword])
  const meta = Buffer.concat([
    Buffer.from('Photoshop 3.0\0' + '8BIM'),
    Buffer.from([4, 4, 0, 0, 0, 0, 0, block.length]),
    block
  ])
  const image = Buffer.concat([
    jpg.subarray(0, 2),
    Buffer.from([255, 237, 0, meta.length + 2]),
    meta,
    jpg.subarray(2)
  ])
  const iptc = path.join(input, 'iptc.jpg')
  fs.writeFileSync(iptc, image)
  await btn('偏好设置').click()
  const iptcRow = $('.prefRow').filter({ hasText: '读取 IPTC' })
  await iptcRow.locator('input').click()
  await iptcRow.locator('input:checked').waitFor()
  await page.keyboard.press('Escape')
  await call('import', [iptc])
  await $('.navrow[title="landscape"]').waitFor()
  await $('[data-card][title="iptc.jpg"]').click()
  await page.keyboard.press('f')
  await page.getByPlaceholder('筛选文件夹').fill('专题摄影')
  await page.keyboard.press('Enter')
  await $('.folderrow[title="专题摄影"]').waitFor()
  await page.waitForFunction(
    () => document.querySelector('.folderrow[title="专题摄影"] small')?.innerText === '1'
  )
  await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()
      .items.find((x) => x.label === '视图')
      .submenu.items.find((x) => x.label === '快速跳转')
      .click()
  )
  await $('.dialog-jump input').fill('专题')
  await page.keyboard.press('Enter')
  await count(1)
  await $('[data-card]').click()
  await $('.phi-inspector').waitFor()
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  assert.equal(await $('.phi-picker').count(), 0, 'F must not reopen the folder picker after changing views')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('.phv-plane img')?.naturalWidth > 0)
  await page.keyboard.press('Escape')
  await $('.navrow[title="全部素材"]').click()
  await btn('条件筛选').click()
  await $('.dialog-filter input[placeholder="多个标签用逗号分隔"]').fill('landscape')
  await $('.dialog-filter input[placeholder="可选，输入筛选预设名称"]').fill('摄影精选')
  await btn('存为预设').click()
  await btn('摄影精选').waitFor()
  await btn('取消').click()
  await btn('条件筛选').click()
  await btn('摄影精选').click()
  await btn('应用筛选').click()
  await count(1)
  assert.equal(await $('[data-card] .asset-caption span').innerText(), 'iptc')
  assert.deepEqual(failures, [])
  console.log('11 IPTC keyword, F creation, menu jump, space preview and saved filter preset')
}

check()
  .catch(async (err) => {
    console.error(err)
    if (page && !page.isClosed()) {
      console.error((await page.locator('body').innerText()).slice(-460))
      await shot('error').catch(() => {})
    }
    process.exitCode = 1
  })
  .finally(async () => {
    if (app) await app.close().catch(() => {})
    await fs.promises.rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })
